import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppMixerView } from './components/AppMixerView';
import { BasicEqView } from './components/BasicEqView';
import { GraphicEqView } from './components/GraphicEqView';
import { HeaderBar } from './components/HeaderBar';
import { ModeTabs, type ActiveTab } from './components/ModeTabs';
import { ParametricEqCanvas } from './components/ParametricEqCanvas';
import { PresetsAutoEqView } from './components/PresetsAutoEqView';
import { VolumeBalancePanel } from './components/VolumeBalancePanel';
import { FrequencyResponseCalculator } from './core/dsp/FrequencyResponseCalculator';
import { AudioGatewayFactory } from './core/gateways/AudioGatewayFactory';
import type {
  AppSessionDto,
  AudioDeviceDto,
  AutoEqProfileEntry,
  EqBandDto,
  EqMode,
  PresetDto,
} from './core/models/AudioTypes';
import { EqProfileModel } from './core/models/EqProfileModel';
import { AutoEqCatalogService } from './core/services/AutoEqCatalogService';
import { PresetService } from './core/services/PresetService';

export function App() {
  const gateway = useMemo(() => AudioGatewayFactory.create(), []);
  const autoEqService = useMemo(() => new AutoEqCatalogService(), []);
  const presetService = useMemo(
    () => new PresetService(gateway, autoEqService),
    [gateway, autoEqService],
  );
  const calculator = useMemo(() => new FrequencyResponseCalculator(), []);

  const [devices, setDevices] = useState<AudioDeviceDto[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [sessions, setSessions] = useState<AppSessionDto[]>([]);
  const [presets, setPresets] = useState<PresetDto[]>([]);
  const [profile, setProfile] = useState<EqProfileModel>(() =>
    EqProfileModel.createDefault('advanced'),
  );
  const [activeTab, setActiveTab] = useState<ActiveTab>('advanced');
  const [linkedPresetIdForDevice, setLinkedPresetIdForDevice] = useState<string | null>(null);

  const isTauri = AudioGatewayFactory.isTauriRuntime();
  const persistTimerRef = useRef<number | null>(null);

  const commitProfile = useCallback(
    (next: EqProfileModel) => {
      setProfile(next);
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
      }
      persistTimerRef.current = window.setTimeout(() => {
        void gateway.applyDspState(next.toDto());
      }, 24);
    },
    [gateway],
  );

  // Initial hydration from gateway
  useEffect(() => {
    let active = true;
    async function bootstrap() {
      const [devList, dspDto, allPresets, appList] = await Promise.all([
        gateway.getAudioDevices(),
        gateway.getDspState(),
        presetService.listAllPresets(),
        gateway.getAppSessions(),
      ]);
      if (!active) return;

      setDevices(devList);
      const defaultDev = devList.find((d) => d.isDefault) ?? devList[0];
      const devId = defaultDev?.id ?? '';
      setSelectedDeviceId(devId);
      setPresets(allPresets);
      setSessions(appList);

      const loadedProfile = EqProfileModel.fromDto(dspDto);
      setProfile(loadedProfile);
      setActiveTab(loadedProfile.mode);
      if (devId) {
        setLinkedPresetIdForDevice(presetService.findSuperPresetIdForDevice(devId));
      }
    }

    void bootstrap();
    return () => {
      active = false;
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
      }
    };
  }, [gateway, presetService]);

  // Live VU meter polling when App Mixer tab is open
  useEffect(() => {
    if (activeTab !== 'mixer') return;
    let cancelled = false;

    const poll = async () => {
      const nextSessions = await gateway.getAppSessions();
      if (!cancelled) setSessions(nextSessions);
    };

    void poll();
    const timer = window.setInterval(() => void poll(), 110);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [activeTab, gateway]);

  const handleSelectDevice = async (deviceId: string) => {
    setSelectedDeviceId(deviceId);
    const linked = await presetService.resolveSuperPresetForDevice(deviceId);
    setLinkedPresetIdForDevice(linked?.id ?? null);
    if (linked) {
      const next = profile.applyPreset(linked);
      commitProfile(next);
    }
  };

  const handleSelectTab = (tab: ActiveTab) => {
    setActiveTab(tab);
    if (tab === 'basic' || tab === 'advanced' || tab === 'expert') {
      const nextMode: EqMode = tab;
      if (profile.mode !== nextMode) {
        commitProfile(profile.switchMode(nextMode, calculator));
      }
    }
  };

  const handleUpdateBand = (bandId: string, patch: Partial<EqBandDto>) => {
    const next = profile.updateBand(bandId, (band) => {
      let updated = band;
      if (patch.frequencyHz !== undefined) updated = updated.withFrequency(patch.frequencyHz);
      if (patch.gainDb !== undefined) updated = updated.withGain(patch.gainDb);
      if (patch.qFactor !== undefined) updated = updated.withQ(patch.qFactor);
      if (patch.filterType !== undefined) updated = updated.withFilterType(patch.filterType);
      if (patch.channelMask !== undefined) updated = updated.withChannelMask(patch.channelMask);
      if (patch.enabled !== undefined) updated = updated.withEnabled(patch.enabled);
      return updated;
    });
    commitProfile(next);
  };

  const handleAppVolume = async (sessionId: string, volume: number) => {
    setSessions((prev) => prev.map((s) => (s.id === sessionId ? { ...s, volume } : s)));
    await gateway.setAppVolume(sessionId, volume);
  };

  const handleAppMute = async (sessionId: string, muted: boolean) => {
    setSessions((prev) =>
      prev.map((s) => (s.id === sessionId ? { ...s, muted, peakLevel: muted ? 0 : s.peakLevel } : s)),
    );
    await gateway.setAppMute(sessionId, muted);
  };

  const handleApplyPreset = (preset: PresetDto) => {
    const next = profile.applyPreset(preset);
    commitProfile(next);
    setActiveTab(next.mode);
  };

  const handleSavePreset = async (name: string) => {
    const saved = await presetService.saveUserPreset(name, profile);
    const updatedList = await presetService.listAllPresets();
    setPresets(updatedList);
    commitProfile(profile.applyPreset(saved));
  };

  const handleDeletePreset = async (presetId: string) => {
    await presetService.deleteUserPreset(presetId);
    const updatedList = await presetService.listAllPresets();
    setPresets(updatedList);
    if (linkedPresetIdForDevice === presetId) {
      setLinkedPresetIdForDevice(null);
    }
  };

  const handleToggleSuperPreset = async (preset: PresetDto) => {
    if (!selectedDeviceId) return;
    if (linkedPresetIdForDevice === preset.id) {
      presetService.unlinkDevice(selectedDeviceId);
      setLinkedPresetIdForDevice(null);
    } else {
      await presetService.linkPresetToDevice(preset, selectedDeviceId);
      setLinkedPresetIdForDevice(preset.id);
    }
    setPresets(await presetService.listAllPresets());
  };

  const handleApplyAutoEq = async (entry: AutoEqProfileEntry) => {
    const autoPreset = presetService.createAutoEqPreset(entry);
    const next = profile.applyPreset(autoPreset);
    commitProfile(next);
    setActiveTab('expert');
  };

  const bandDtos = useMemo(() => profile.bands.map((b) => b.toDto()), [profile.bands]);
  const suggestedPreampDb = useMemo(
    () => profile.calculateAutoPreampDb(calculator),
    [profile, calculator],
  );
  const currentDevice = devices.find((d) => d.id === selectedDeviceId) ?? null;

  return (
    <main className={`popover-shell ${profile.bypass ? 'popover-shell--bypassed' : ''}`}>
      <HeaderBar
        devices={devices}
        selectedDeviceId={selectedDeviceId}
        enabled={!profile.bypass}
        onSelectDevice={(id) => void handleSelectDevice(id)}
        onToggleEnabled={() => commitProfile(profile.withBypass(!profile.bypass))}
      />

      <VolumeBalancePanel
        preampDb={profile.preampDb}
        balance={profile.balance}
        limiterEnabled={profile.limiterEnabled}
        suggestedPreampDb={suggestedPreampDb}
        onChangePreampDb={(db) => commitProfile(profile.withPreampDb(db))}
        onChangeBalance={(bal) => commitProfile(profile.withBalance(bal))}
        onToggleLimiter={() => commitProfile(profile.withLimiterEnabled(!profile.limiterEnabled))}
        onApplyAutoPreamp={() => commitProfile(profile.withPreampDb(suggestedPreampDb))}
      />

      <ModeTabs activeTab={activeTab} onSelectTab={handleSelectTab} />

      {activeTab === 'basic' && (
        <BasicEqView
          bands={bandDtos}
          bypass={profile.bypass}
          onChangeBandGain={(id, gainDb) => handleUpdateBand(id, { gainDb })}
          onResetAll={() => commitProfile(profile.resetBands())}
        />
      )}

      {activeTab === 'advanced' && (
        <GraphicEqView
          bands={bandDtos}
          bypass={profile.bypass}
          onChangeBandGain={(id, gainDb) => handleUpdateBand(id, { gainDb })}
          onResetAll={() => commitProfile(profile.resetBands())}
        />
      )}

      {activeTab === 'expert' && (
        <ParametricEqCanvas
          bands={bandDtos}
          bypass={profile.bypass}
          onUpdateBand={handleUpdateBand}
          onAddBand={(partial) => commitProfile(profile.addBand(partial))}
          onRemoveBand={(id) => commitProfile(profile.removeBand(id))}
          onResetAll={() => commitProfile(profile.resetBands())}
        />
      )}

      {activeTab === 'mixer' && (
        <AppMixerView
          sessions={sessions}
          onChangeVolume={(id, vol) => void handleAppVolume(id, vol)}
          onToggleMute={(id, muted) => void handleAppMute(id, muted)}
        />
      )}

      {activeTab === 'presets' && (
        <PresetsAutoEqView
          presets={presets}
          activePresetId={profile.activePresetId}
          currentDevice={currentDevice}
          linkedPresetIdForDevice={linkedPresetIdForDevice}
          autoEqService={autoEqService}
          onApplyPreset={handleApplyPreset}
          onSavePreset={(name) => void handleSavePreset(name)}
          onDeletePreset={(id) => void handleDeletePreset(id)}
          onToggleSuperPreset={(p) => void handleToggleSuperPreset(p)}
          onApplyAutoEq={(entry) => void handleApplyAutoEq(entry)}
        />
      )}

      <footer className="footer-bar mono">
        <span>{isTauri ? 'WASAPI / APO Bridge' : 'Preview Mode (Mock Gateway)'}</span>
        <span>48 kHz · 32-bit Float</span>
      </footer>
    </main>
  );
}
