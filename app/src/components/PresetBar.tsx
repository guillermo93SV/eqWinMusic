import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Check,
  Download,
  Pencil,
  Plus,
  Save,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { AudioDeviceDto, PresetDto } from '../core/models/AudioTypes';
import type { CompareSlot } from '../core/services/AbCompareController';

export interface PresetBarProps {
  readonly presets: readonly PresetDto[];
  readonly activePresetId: string | null;
  readonly isModified: boolean;
  readonly currentDevice: AudioDeviceDto | null;
  readonly linkedPresetIdForDevice: string | null;
  readonly activeCompareSlot: CompareSlot;
  readonly compareHasDiff: boolean;
  readonly onSwitchCompareSlot: (slot: CompareSlot) => void;
  readonly onCopyCompareSlot: () => void;
  readonly onApplyPreset: (preset: PresetDto) => void;
  readonly onUpdatePreset: (preset: PresetDto) => void;
  readonly onSavePresetAs: (name: string) => void;
  readonly onRenamePreset: (preset: PresetDto, newName: string) => void;
  readonly onDeletePreset: (presetId: string) => void;
  readonly onToggleSuperPreset: (preset: PresetDto) => void;
  readonly onExportCurrentPreset: () => void;
  readonly onImportPresetFile: (content: string, fileName: string) => Promise<void>;
}

type InlineEditorMode = null | 'new' | 'rename';

/**
 * Full-CRUD VST-style studio preset bar:
 * - 1-click Save (overwrites active user preset in place without prompting for a name)
 * - + New / Save As (creates a new user preset from current rack state)
 * - Inline Rename (edits active user preset name in place)
 * - Per-device Star pin (auto-loads preset when that speaker/headphone connects)
 * - 2-click Delete confirmation guard for user presets
 */
export function PresetBar({
  presets,
  activePresetId,
  isModified,
  currentDevice,
  linkedPresetIdForDevice,
  activeCompareSlot,
  compareHasDiff,
  onSwitchCompareSlot,
  onCopyCompareSlot,
  onApplyPreset,
  onUpdatePreset,
  onSavePresetAs,
  onRenamePreset,
  onDeletePreset,
  onToggleSuperPreset,
  onExportCurrentPreset,
  onImportPresetFile,
}: PresetBarProps) {
  const [editorMode, setEditorMode] = useState<InlineEditorMode>(null);
  const [draftName, setDraftName] = useState('');
  const [justSaved, setJustSaved] = useState(false);
  const [justCopied, setJustCopied] = useState(false);
  const [importNotice, setImportNotice] = useState<{ kind: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [confirmDelete, setConfirmDelete] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const savedTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<number | null>(null);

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
  const isUserPreset = Boolean(activePreset && activePreset.category !== 'factory');
  const isLinkedToDevice = Boolean(
    activePreset && linkedPresetIdForDevice && activePreset.id === linkedPresetIdForDevice,
  );

  useEffect(() => {
    setConfirmDelete(false);
  }, [activePresetId]);

  useEffect(() => {
    if (editorMode) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editorMode]);

  useEffect(() => {
    return () => {
      if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  const flashNotice = (kind: 'ok' | 'err', text: string) => {
    setImportNotice({ kind, text });
    if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setImportNotice(null), 2600);
  };

  const handleCopySlot = () => {
    onCopyCompareSlot();
    setJustCopied(true);
    if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => setJustCopied(false), 1100);
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      await onImportPresetFile(text, file.name);
      flashNotice('ok', 'Imported');
    } catch (err) {
      flashNotice('err', err instanceof Error ? err.message : 'Import failed');
    }
  };

  const flashSavedFeedback = () => {
    setJustSaved(true);
    if (savedTimerRef.current !== null) {
      window.clearTimeout(savedTimerRef.current);
    }
    savedTimerRef.current = window.setTimeout(() => setJustSaved(false), 1600);
  };

  const handleSelectChange = (presetId: string) => {
    const found = presets.find((p) => p.id === presetId);
    if (found) {
      setConfirmDelete(false);
      onApplyPreset(found);
    }
  };

  const handleDirectSave = () => {
    if (!activePreset || !isUserPreset) return;
    onUpdatePreset(activePreset);
    flashSavedFeedback();
  };

  const openSaveAs = () => {
    setConfirmDelete(false);
    setDraftName(activePreset ? `${activePreset.name} (Copy)` : '');
    setEditorMode('new');
  };

  const openRename = () => {
    if (!activePreset || !isUserPreset) return;
    setConfirmDelete(false);
    setDraftName(activePreset.name);
    setEditorMode('rename');
  };

  const handleConfirmInline = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftName.trim();
    if (!trimmed) return;

    if (editorMode === 'rename' && activePreset && isUserPreset) {
      onRenamePreset(activePreset, trimmed);
    } else {
      onSavePresetAs(trimmed);
      flashSavedFeedback();
    }
    setDraftName('');
    setEditorMode(null);
  };

  const handleDeleteClick = () => {
    if (!activePreset || !isUserPreset) return;
    if (!confirmDelete) {
      setConfirmDelete(true);
      return;
    }
    onDeletePreset(activePreset.id);
    setConfirmDelete(false);
  };

  const shortDeviceLabel = currentDevice?.name.replace(/\s*\([^)]*\)\s*/g, ' ').trim() || '';

  return (
    <div className="preset-bar" role="region" aria-label="Studio Presets">
      <span className="preset-bar-label mono">PRESET</span>

      {editorMode ? (
        <form className="preset-save-inline" onSubmit={handleConfirmInline}>
          <input
            ref={inputRef}
            type="text"
            className="preset-inline-input"
            placeholder={editorMode === 'rename' ? 'Rename preset...' : 'New preset name...'}
            aria-label={editorMode === 'rename' ? 'Rename preset' : 'New preset name'}
            value={draftName}
            onChange={(e) => setDraftName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setEditorMode(null);
                setDraftName('');
              }
            }}
          />
          <button
            type="submit"
            className="mini-badge-btn mini-badge-btn--active"
            disabled={!draftName.trim()}
            aria-label={editorMode === 'rename' ? 'Confirm rename preset' : 'Confirm save new preset'}
          >
            <Check size={11} aria-hidden="true" />
            <span>{editorMode === 'rename' ? 'Rename' : 'Create'}</span>
          </button>
          <button
            type="button"
            className="icon-btn icon-btn--xs"
            aria-label="Cancel preset edit"
            onClick={() => {
              setEditorMode(null);
              setDraftName('');
            }}
          >
            <X size={12} aria-hidden="true" />
          </button>
        </form>
      ) : (
        <>
          <select
            className={`preset-select ${isModified && activePreset ? 'preset-select--dirty' : ''}`}
            aria-label="Select studio preset"
            value={activePreset ? activePreset.id : '__custom__'}
            onChange={(e) => handleSelectChange(e.target.value)}
          >
            {!activePreset && (
              <option value="__custom__" disabled>
                Custom Rack (Unsaved)
              </option>
            )}
            {userPresets.length > 0 && (
              <optgroup label="My Presets">
                {userPresets.map((preset) => {
                  const star = preset.id === linkedPresetIdForDevice ? '★ ' : '';
                  const dirtyDot = preset.id === activePreset?.id && isModified ? ' •' : '';
                  return (
                    <option key={preset.id} value={preset.id}>
                      {`${star}${preset.name}${dirtyDot}`}
                    </option>
                  );
                })}
              </optgroup>
            )}
            <optgroup label="Factory Presets">
              {factoryPresets.map((preset) => {
                const star = preset.id === linkedPresetIdForDevice ? '★ ' : '';
                const dirtyDot = preset.id === activePreset?.id && isModified ? ' •' : '';
                return (
                  <option key={preset.id} value={preset.id}>
                    {`${star}${preset.name}${dirtyDot}`}
                  </option>
                );
              })}
            </optgroup>
          </select>

          <div className="preset-bar-actions">
            {isUserPreset && activePreset ? (
              <>
                {/* 1-Click Direct Overwrite Save */}
                <button
                  type="button"
                  className={`mini-badge-btn ${
                    justSaved
                      ? 'mini-badge-btn--sage'
                      : isModified
                        ? 'mini-badge-btn--active'
                        : ''
                  }`}
                  disabled={!isModified && !justSaved}
                  aria-label={`Save changes to ${activePreset.name}`}
                  onClick={handleDirectSave}
                >
                  {justSaved ? (
                    <>
                      <Check size={11} aria-hidden="true" />
                      <span>Saved</span>
                    </>
                  ) : (
                    <>
                      <Save size={11} aria-hidden="true" />
                      <span>Save</span>
                    </>
                  )}
                </button>

                {/* Save As New */}
                <button
                  type="button"
                  className="mini-badge-btn"
                  aria-label="Save as a new preset"
                  onClick={openSaveAs}
                >
                  <Plus size={11} aria-hidden="true" />
                  <span>New</span>
                </button>

                {/* Rename in place */}
                <button
                  type="button"
                  className="icon-btn icon-btn--xs"
                  aria-label={`Rename preset ${activePreset.name}`}
                  onClick={openRename}
                >
                  <Pencil size={11} aria-hidden="true" />
                </button>
              </>
            ) : (
              /* Factory preset or unsaved custom -> Save As New */
              <button
                type="button"
                className={`mini-badge-btn ${
                  justSaved
                    ? 'mini-badge-btn--sage'
                    : isModified
                      ? 'mini-badge-btn--active'
                      : ''
                }`}
                aria-label="Save current rack settings as a new user preset"
                onClick={openSaveAs}
              >
                {justSaved ? (
                  <>
                    <Check size={11} aria-hidden="true" />
                    <span>Saved</span>
                  </>
                ) : (
                  <>
                    <Save size={11} aria-hidden="true" />
                    <span>Save As</span>
                  </>
                )}
              </button>
            )}

            {/* Pin to Output Device */}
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

            {/* Delete User Preset with 2-click inline guard */}
            {isUserPreset && activePreset && (
              <button
                type="button"
                className={
                  confirmDelete
                    ? 'mini-badge-btn mini-badge-btn--danger'
                    : 'icon-btn icon-btn--xs'
                }
                aria-label={
                  confirmDelete
                    ? `Confirm delete preset ${activePreset.name}`
                    : `Delete preset ${activePreset.name}`
                }
                onClick={handleDeleteClick}
                onBlur={() => setConfirmDelete(false)}
              >
                <Trash2 size={11} aria-hidden="true" />
                {confirmDelete && <span>Confirm?</span>}
              </button>
            )}

            <span className="preset-bar-divider" aria-hidden="true" />

            {/* Instant A / B Compare Switch + Copy */}
            <div className="ab-compare-group" role="group" aria-label="A/B compare slots">
              <button
                type="button"
                aria-pressed={activeCompareSlot === 'A'}
                className={`ab-slot-btn mono ${
                  activeCompareSlot === 'A' ? 'ab-slot-btn--active' : ''
                }`}
                onClick={() => onSwitchCompareSlot('A')}
              >
                A
              </button>
              <button
                type="button"
                aria-pressed={activeCompareSlot === 'B'}
                className={`ab-slot-btn mono ${
                  activeCompareSlot === 'B' ? 'ab-slot-btn--active' : ''
                }`}
                onClick={() => onSwitchCompareSlot('B')}
              >
                B
                {compareHasDiff && <span className="ab-diff-dot" aria-hidden="true" />}
              </button>
              <button
                type="button"
                className={`ab-copy-btn mono ${justCopied ? 'ab-copy-btn--ok' : ''}`}
                aria-label={
                  activeCompareSlot === 'A' ? 'Copy slot A to slot B' : 'Copy slot B to slot A'
                }
                onClick={handleCopySlot}
              >
                {justCopied ? (
                  <Check size={10} aria-hidden="true" />
                ) : (
                  <>
                    <ArrowLeftRight size={10} aria-hidden="true" />
                    <span>{activeCompareSlot === 'A' ? 'A→B' : 'B→A'}</span>
                  </>
                )}
              </button>
            </div>

            <span className="preset-bar-divider" aria-hidden="true" />

            {/* Import (.json / EqualizerAPO .txt) & Export (.json) */}
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.txt"
              className="sr-only-input"
              aria-label="Import preset JSON or EqualizerAPO text file"
              onChange={(e) => void handleFileChange(e)}
            />
            <button
              type="button"
              className="icon-btn icon-btn--xs"
              aria-label="Import preset from JSON or EqualizerAPO text file"
              onClick={() => fileInputRef.current?.click()}
            >
              <Upload size={11} aria-hidden="true" />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn--xs"
              aria-label="Export current preset to JSON file"
              onClick={onExportCurrentPreset}
            >
              <Download size={11} aria-hidden="true" />
            </button>

            {importNotice && (
              <span
                className={`preset-import-notice mono ${
                  importNotice.kind === 'err' ? 'preset-import-notice--err' : ''
                }`}
                role="status"
              >
                {importNotice.text}
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
