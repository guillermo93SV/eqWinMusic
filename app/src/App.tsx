import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppMixerView } from './components/AppMixerView';
import { HeaderBar, type WorkspaceView } from './components/HeaderBar';
import { MasterOutputVisualizer } from './components/MasterOutputVisualizer';
import { PresetsAutoEqView } from './components/PresetsAutoEqView';
import { RackModuleEditor } from './components/RackModuleEditor';
import { VerticalSignalRack } from './components/VerticalSignalRack';
import { FrequencyResponseCalculator } from './core/dsp/FrequencyResponseCalculator';
import { OutputMeterMath } from './core/dsp/OutputMeterMath';
import { AudioGatewayFactory } from './core/gateways/AudioGatewayFactory';
import type {
  ApoStatusDto,
  AppSessionDto,
  AudioDeviceDto,
  AutoEqProfileEntry,
  CaptureDeviceDto,
  EngineStatusDto,
  EqBandDto,
  EqMode,
  MasterVolumeDto,
  PresetDto,
} from './core/models/AudioTypes';
import { isAuxPassFilterBand } from './core/models/EqModeTemplates';
import { EqProfileModel } from './core/models/EqProfileModel';
import { SignalRackModel, type RackModuleId } from './core/models/SignalRackModel';
import { AutoEqCatalogService } from './core/services/AutoEqCatalogService';
import { EngineRoutingHelper } from './core/services/EngineRoutingHelper';
import { LiveSpectrumController } from './core/services/LiveSpectrumController';
import { PresetService } from './core/services/PresetService';

const NARROW_MEDIA_QUERY = '(max-width: 839px)';

export function App() {
  const isTauri = AudioGatewayFactory.isTauriRuntime();
  const gateway = useMemo(() => AudioGatewayFactory.create(), []);
  const autoEqService = useMemo(() => new AutoEqCatalogService(), []);
  const presetService = useMemo(
    () => new PresetService(gateway, autoEqService),
    [gateway, autoEqService],
  );
  const calculator = useMemo(() => new FrequencyResponseCalculator(), []);
  const spectrumController = useMemo(
    () =>
      new LiveSpectrumController(gateway, {
        binCount: 64,
        allowDemoFallback: !isTauri,
        calculator,
      }),
    [gateway, isTauri, calculator],
  );

  const [devices, setDevices] = useState<AudioDeviceDto[]>([]);
  const [captureDevices, setCaptureDevices] = useState<CaptureDeviceDto[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [masterVolume, setMasterVolume] = useState<MasterVolumeDto>({ level: 0.8, muted: false });
  const [apoStatus, setApoStatus] = useState<ApoStatusDto | null>(null);
  const [engineStatus, setEngineStatus] = useState<EngineStatusDto | null>(null);
  const [autostartEnabled, setAutostartEnabled] = useState<boolean>(false);
  const [sessions, setSessions] = useState<AppSessionDto[]>([]);
  const [presets, setPresets] = useState<PresetDto[]>([]);
  const [profile, setProfile] = useState<EqProfileModel>(() =>
    EqProfileModel.createDefault('advanced'),
  );
  const [workspaceView, setWorkspaceView] = useState<WorkspaceView>('rack');
  const [selectedModuleId, setSelectedModuleId] = useState<RackModuleId>('eq');
  const [hoveredModuleId, setHoveredModuleId] = useState<RackModuleId | null>(null);
  const [linkedPresetIdForDevice, setLinkedPresetIdForDevice] = useState<string | null>(null);
  const [clipLatched, setClipLatched] = useState(false);
  const [outputPeakDbfs, setOutputPeakDbfs] = useState<number>(-60);
  const [isNarrowLayout, setIsNarrowLayout] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia(NARROW_MEDIA_QUERY).matches : false,
  );

  const persistTimerRef = useRef<number | null>(null);
  const lastAppliedJsonRef = useRef<string>('');
  const rememberedEqBandIdsRef = useRef<Set<string> | null>(null);

  const commitProfile = useCallback(
    (next: EqProfileModel) => {
      setProfile(next);
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
      }
      persistTimerRef.current = window.setTimeout(() => {
        const dto = next.toDto();
        lastAppliedJsonRef.current = JSON.stringify(dto);
        void gateway.applyDspState(dto);
      }, 24);
    },
    [gateway],
  );

  // Sync narrow vertical rack accordion mode with window width (< 840px)
  useEffect(() => {
    const mq = window.matchMedia(NARROW_MEDIA_QUERY);
    const onChange = (event: MediaQueryListEvent) => setIsNarrowLayout(event.matches);
    setIsNarrowLayout(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Initial bootstrap + live spectrum, device, DSP, and engine status event subscriptions
  useEffect(() => {
    let active = true;
    const unsubs: Array<() => void> = [];

    async function bootstrap() {
      const [
        devList,
        capList,
        dspDto,
        allPresets,
        appList,
        masterVol,
        status,
        engStatus,
        autostart,
      ] = await Promise.all([
        gateway.getAudioDevices(),
        gateway.getCaptureDevices(),
        gateway.getDspState(),
        presetService.listAllPresets(),
        gateway.getAppSessions(),
        gateway.getMasterVolume(),
        gateway.getApoStatus(),
        gateway.getEngineStatus(),
        gateway.getAutostartEnabled(),
      ]);
      if (!active) return;

      setDevices(devList);
      setCaptureDevices(capList);
      setPresets(allPresets);
      setSessions(appList);
      setMasterVolume(masterVol);
      setApoStatus(status);
      setEngineStatus(engStatus);
      setAutostartEnabled(autostart);

      const headerDevices = EngineRoutingHelper.getHeaderOutputDevices(devList);
      const initialDevId = EngineRoutingHelper.resolveSelectedOutputId(
        headerDevices,
        engStatus,
        '',
      );
      setSelectedDeviceId(initialDevId);

      const loadedProfile = EqProfileModel.fromDto(dspDto);
      lastAppliedJsonRef.current = JSON.stringify(dspDto);
      setProfile(loadedProfile);
      if (initialDevId) {
        setLinkedPresetIdForDevice(presetService.findSuperPresetIdForDevice(initialDevId));
      }

      await spectrumController.start();

      const unsubDevices = await gateway.subscribeToDevicesChanged((nextDevices) => {
        if (!active) return;
        setDevices(nextDevices);
        void gateway.getCaptureDevices().then((caps) => active && setCaptureDevices(caps));
        const nextPhysical = EngineRoutingHelper.getHeaderOutputDevices(nextDevices);
        const nextDefault = nextPhysical.find((d) => d.isDefault) ?? nextPhysical[0];
        if (nextDefault) {
          setSelectedDeviceId((prev) =>
            nextPhysical.some((d) => d.id === prev) ? prev : nextDefault.id,
          );
          void presetService.resolveSuperPresetForDevice(nextDefault.id).then((linked) => {
            if (!active) return;
            setLinkedPresetIdForDevice(linked?.id ?? null);
            if (linked) {
              setProfile((prev) => {
                const applied = prev.applyPreset(linked);
                void gateway.applyDspState(applied.toDto());
                return applied;
              });
            }
          });
        }
      });

      const unsubDsp = await gateway.subscribeToDspStateChanged((externalDto) => {
        if (!active) return;
        const serialized = JSON.stringify(externalDto);
        if (serialized === lastAppliedJsonRef.current) return;
        lastAppliedJsonRef.current = serialized;
        setProfile(EqProfileModel.fromDto(externalDto));
      });

      const unsubEngine = await gateway.subscribeToEngineStatusChanged((nextStatus) => {
        if (!active) return;
        setEngineStatus(nextStatus);
        if (nextStatus.active && nextStatus.renderDeviceId) {
          setSelectedDeviceId(nextStatus.renderDeviceId);
        }
      });

      if (!active) {
        unsubDevices();
        unsubDsp();
        unsubEngine();
        spectrumController.stop();
        return;
      }
      unsubs.push(unsubDevices, unsubDsp, unsubEngine);
    }

    void bootstrap();

    const statusInterval = window.setInterval(() => {
      void gateway.getApoStatus().then((status) => active && setApoStatus(status));
      void gateway.getMasterVolume().then((vol) => active && setMasterVolume(vol));
    }, 3000);

    return () => {
      active = false;
      window.clearInterval(statusInterval);
      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
      }
      spectrumController.stop();
      unsubs.forEach((fn) => fn());
    };
  }, [gateway, presetService, spectrumController]);

  // Low-rate (6 Hz) output peak sampling for VerticalSignalRack OUT terminal & cable glow
  useEffect(() => {
    const timer = window.setInterval(() => {
      const snap = spectrumController.getSnapshot();
      const maxPeak = Math.max(snap.peakLeft, snap.peakRight);
      const nextDb = OutputMeterMath.linearPeakToDbfs(maxPeak);
      setOutputPeakDbfs((prev) => (Math.abs(prev - nextDb) >= 0.4 ? nextDb : prev));
    }, 170);
    return () => window.clearInterval(timer);
  }, [spectrumController]);

  // Live Engine Status & Limiter GR polling (200 ms active / 500 ms Tauri standby)
  const isEngineActive = Boolean(engineStatus?.active);
  useEffect(() => {
    if (!isTauri && !isEngineActive) return;
    let cancelled = false;
    const pollMs = isEngineActive ? 200 : 500;

    const timer = window.setInterval(() => {
      void gateway.getEngineStatus().then((next) => {
        if (!cancelled) setEngineStatus(next);
      });
    }, pollMs);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [gateway, isTauri, isEngineActive]);

  // Live Windows App Mixer VU & session polling (~150 ms while Mixer workspace is open)
  useEffect(() => {
    if (workspaceView !== 'mixer') return;
    let cancelled = false;

    const poll = async () => {
      const nextSessions = await gateway.getAppSessions();
      if (!cancelled) setSessions(nextSessions);
    };

    void poll();
    const timer = window.setInterval(() => void poll(), 150);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [workspaceView, gateway]);

  const handleSelectDevice = async (deviceId: string) => {
    setSelectedDeviceId(deviceId);
    const [nextStatus, linked] = await Promise.all([
      gateway.selectOutputDevice(deviceId),
      presetService.resolveSuperPresetForDevice(deviceId),
    ]);
    setEngineStatus(nextStatus);
    setLinkedPresetIdForDevice(linked?.id ?? null);
    if (linked) {
      commitProfile(profile.applyPreset(linked));
    }
  };

  const handleToggleAutostart = async (enabled: boolean) => {
    const confirmed = await gateway.setAutostartEnabled(enabled);
    setAutostartEnabled(confirmed);
  };

  const handleStartPassthrough = async (
    captureDeviceId: string | null,
    renderDeviceId: string | null,
  ) => {
    const nextStatus = await gateway.startPassthroughEngine(captureDeviceId, renderDeviceId);
    setEngineStatus(nextStatus);
    if (nextStatus.renderDeviceId) {
      setSelectedDeviceId(nextStatus.renderDeviceId);
    }
  };

  const handleStopPassthrough = async () => {
    const nextStatus = await gateway.stopPassthroughEngine();
    setEngineStatus(nextStatus);
  };

  const handleMasterVolumeChange = (level: number) => {
    setMasterVolume((prev) => ({ ...prev, level }));
    void gateway.setMasterVolume(level);
  };

  const handleMasterMuteToggle = (muted: boolean) => {
    setMasterVolume((prev) => ({ ...prev, muted }));
    void gateway.setMasterMute(muted);
  };

  const handleSelectEqMode = (nextMode: EqMode) => {
    if (profile.mode !== nextMode) {
      commitProfile(profile.switchMode(nextMode, calculator));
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

  const handleToggleRackModule = (moduleId: RackModuleId) => {
    if (moduleId === 'leveler') {
      commitProfile(profile.withInputLeveler({ enabled: !profile.inputLeveler.enabled }));
      return;
    }
    if (moduleId === 'epicenter') {
      commitProfile(profile.withEpicenter({ enabled: !profile.epicenter.enabled }));
      return;
    }
    if (moduleId === 'output') {
      commitProfile(profile.withLimiterEnabled(!profile.limiterEnabled));
      return;
    }

    // Non-destructive EQ + Shelves toggle: remember enabled band IDs before disabling
    const anyEnabled = profile.bands.some((b) => b.enabled);
    if (anyEnabled) {
      rememberedEqBandIdsRef.current = new Set(
        profile.bands.filter((b) => b.enabled).map((b) => b.id),
      );
      const disabledBands = profile.bands.map((b) => b.withEnabled(false).toDto());
      commitProfile(EqProfileModel.fromDto({ ...profile.toDto(), bands: disabledBands }));
    } else {
      const restoreIds = rememberedEqBandIdsRef.current;
      const restoredBands = profile.bands.map((b) => {
        const dto = b.toDto();
        const shouldEnable = restoreIds
          ? restoreIds.has(b.id)
          : !isAuxPassFilterBand(dto);
        return b.withEnabled(shouldEnable).toDto();
      });
      commitProfile(EqProfileModel.fromDto({ ...profile.toDto(), bands: restoredBands }));
    }
  };

  const handleAppVolume = async (sessionId: string, volume: number) => {
    setSessions((prev) => prev.map((s) => (s.id === sessionId ? { ...s, volume } : s)));
    await gateway.setAppVolume(sessionId, volume);
  };

  const handleAppMute = async (sessionId: string, muted: boolean) => {
    setSessions((prev) =>
      prev.map((s) =>
        s.id === sessionId ? { ...s, muted, peakLevel: muted ? 0 : s.peakLevel } : s,
      ),
    );
    await gateway.setAppMute(sessionId, muted);
  };

  const handleApplyPreset = (preset: PresetDto) => {
    const next = profile.applyPreset(preset);
    commitProfile(next);
    setSelectedModuleId('eq');
    setWorkspaceView('rack');
  };

  const handleSavePreset = async (name: string) => {
    const saved = await presetService.saveUserPreset(name, profile);
    setPresets(await presetService.listAllPresets());
    commitProfile(profile.applyPreset(saved));
  };

  const handleDeletePreset = async (presetId: string) => {
    await presetService.deleteUserPreset(presetId);
    setPresets(await presetService.listAllPresets());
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
    commitProfile(profile.applyPreset(autoPreset));
    setSelectedModuleId('eq');
    setWorkspaceView('rack');
  };

  const bandDtos = useMemo(() => profile.bands.map((b) => b.toDto()), [profile.bands]);
  const hpfBand = useMemo(() => profile.getAuxPassFilter('low').toDto(), [profile]);
  const lpfBand = useMemo(() => profile.getAuxPassFilter('high').toDto(), [profile]);
  const suggestedPreampDb = useMemo(
    () => profile.calculateAutoPreampDb(calculator),
    [profile, calculator],
  );
  const headerDevices = useMemo(
    () => EngineRoutingHelper.getHeaderOutputDevices(devices),
    [devices],
  );
  const resolvedDeviceId = EngineRoutingHelper.resolveSelectedOutputId(
    headerDevices,
    engineStatus,
    selectedDeviceId,
  );
  const currentDevice = headerDevices.find((d) => d.id === resolvedDeviceId) ?? null;

  const rackSnapshot = useMemo(
    () =>
      SignalRackModel.buildSnapshot({
        profile,
        engineStatus,
        masterVolume,
        outputDeviceName: currentDevice?.name ?? engineStatus?.renderDeviceName ?? 'System Output',
        outputPeakDbfs,
        eqPeakBoostDb: Math.abs(suggestedPreampDb),
        clipLatched,
      }),
    [
      profile,
      engineStatus,
      masterVolume,
      currentDevice?.name,
      outputPeakDbfs,
      suggestedPreampDb,
      clipLatched,
    ],
  );

  const highlightedStage: RackModuleId | null = hoveredModuleId ?? selectedModuleId;

  const renderModuleEditor = (moduleId: RackModuleId, inline: boolean) => (
    <RackModuleEditor
      selectedModuleId={moduleId}
      eqMode={profile.mode}
      bands={bandDtos}
      hpfBand={hpfBand}
      lpfBand={lpfBand}
      epicenter={profile.epicenter}
      inputLeveler={profile.inputLeveler}
      inputRmsDbfs={engineStatus?.inputRmsDbfs ?? -60}
      inputLevelerGainDb={engineStatus?.inputLevelerGainDb ?? 0}
      epicenterGrDb={engineStatus?.epicenterGrDb ?? 0}
      preampDb={profile.preampDb}
      suggestedPreampDb={suggestedPreampDb}
      limiterEnabled={profile.limiterEnabled}
      limiterGainReductionDb={engineStatus?.limiterGainReductionDb ?? 0}
      engineActive={isEngineActive}
      balance={profile.balance}
      bypass={profile.bypass}
      clipLatched={clipLatched}
      spectrumController={spectrumController}
      inline={inline}
      onSelectEqMode={handleSelectEqMode}
      onUpdateBand={handleUpdateBand}
      onAddBand={(partial) => commitProfile(profile.addBand(partial))}
      onRemoveBand={(id) => commitProfile(profile.removeBand(id))}
      onUpdateAuxFilter={(kind, patch) => commitProfile(profile.setAuxPassFilter(kind, patch))}
      onResetEq={() => commitProfile(profile.resetBands())}
      onChangeEpicenter={(patch) => commitProfile(profile.withEpicenter(patch))}
      onChangeInputLeveler={(patch) => commitProfile(profile.withInputLeveler(patch))}
      onChangePreampDb={(db) => commitProfile(profile.withPreampDb(db))}
      onToggleLimiter={() => commitProfile(profile.withLimiterEnabled(!profile.limiterEnabled))}
      onApplyAutoPreamp={() => commitProfile(profile.withPreampDb(suggestedPreampDb))}
      onChangeBalance={(bal) => commitProfile(profile.withBalance(bal))}
      onResetClip={() => setClipLatched(false)}
    />
  );

  return (
    <main className={`studio-shell ${profile.bypass ? 'popover-shell--bypassed' : ''}`}>
      <HeaderBar
        devices={devices}
        captureDevices={captureDevices}
        selectedDeviceId={resolvedDeviceId}
        enabled={!profile.bypass}
        apoStatus={apoStatus}
        engineStatus={engineStatus}
        autostartEnabled={autostartEnabled}
        isTauri={isTauri}
        workspaceView={workspaceView}
        onSelectWorkspaceView={setWorkspaceView}
        onSelectDevice={(id) => void handleSelectDevice(id)}
        onToggleEnabled={() => commitProfile(profile.withBypass(!profile.bypass))}
        onToggleAutostart={handleToggleAutostart}
        onStartPassthrough={handleStartPassthrough}
        onStopPassthrough={handleStopPassthrough}
        onHideToTray={() => void gateway.hideToTray()}
        onStartDrag={() => void gateway.startWindowDrag()}
      />

      {workspaceView === 'rack' && (
        <div className="studio-workspace">
          {isNarrowLayout ? (
            <div className="studio-narrow-stack scroll-area">
              <div className="studio-narrow-viz">
                <MasterOutputVisualizer
                  spectrumController={spectrumController}
                  bands={bandDtos}
                  preampDb={profile.preampDb}
                  epicenter={profile.epicenter}
                  inputLevelerEnabled={profile.inputLeveler.enabled}
                  inputLevelerGainDb={engineStatus?.inputLevelerGainDb ?? 0}
                  limiterEnabled={profile.limiterEnabled}
                  limiterGainReductionDb={engineStatus?.limiterGainReductionDb ?? 0}
                  bypass={profile.bypass}
                  highlightedStage={highlightedStage}
                  masterVolume={masterVolume}
                  balance={profile.balance}
                  clipLatched={clipLatched}
                  onTripClip={() => setClipLatched(true)}
                  onResetClip={() => setClipLatched(false)}
                  onChangeMasterVolume={handleMasterVolumeChange}
                  onToggleMasterMute={handleMasterMuteToggle}
                  onChangeBalance={(bal) => commitProfile(profile.withBalance(bal))}
                />
              </div>

              <VerticalSignalRack
                snapshot={rackSnapshot}
                selectedModuleId={selectedModuleId}
                hoveredModuleId={hoveredModuleId}
                onSelectModule={setSelectedModuleId}
                onHoverModule={setHoveredModuleId}
                onToggleModule={handleToggleRackModule}
                renderInlineEditor={(modId) => renderModuleEditor(modId, true)}
              />
            </div>
          ) : (
            <div className="studio-console-grid">
              <VerticalSignalRack
                snapshot={rackSnapshot}
                selectedModuleId={selectedModuleId}
                hoveredModuleId={hoveredModuleId}
                onSelectModule={setSelectedModuleId}
                onHoverModule={setHoveredModuleId}
                onToggleModule={handleToggleRackModule}
              />

              <div className="studio-right-column scroll-area">
                <MasterOutputVisualizer
                  spectrumController={spectrumController}
                  bands={bandDtos}
                  preampDb={profile.preampDb}
                  epicenter={profile.epicenter}
                  inputLevelerEnabled={profile.inputLeveler.enabled}
                  inputLevelerGainDb={engineStatus?.inputLevelerGainDb ?? 0}
                  limiterEnabled={profile.limiterEnabled}
                  limiterGainReductionDb={engineStatus?.limiterGainReductionDb ?? 0}
                  bypass={profile.bypass}
                  highlightedStage={highlightedStage}
                  masterVolume={masterVolume}
                  balance={profile.balance}
                  clipLatched={clipLatched}
                  onTripClip={() => setClipLatched(true)}
                  onResetClip={() => setClipLatched(false)}
                  onChangeMasterVolume={handleMasterVolumeChange}
                  onToggleMasterMute={handleMasterMuteToggle}
                  onChangeBalance={(bal) => commitProfile(profile.withBalance(bal))}
                />

                {renderModuleEditor(selectedModuleId, false)}
              </div>
            </div>
          )}
        </div>
      )}

      {workspaceView === 'mixer' && (
        <div className="studio-secondary-workspace scroll-area">
          <AppMixerView
            sessions={sessions}
            onChangeVolume={(id, vol) => void handleAppVolume(id, vol)}
            onToggleMute={(id, muted) => void handleAppMute(id, muted)}
          />
        </div>
      )}

      {workspaceView === 'presets' && (
        <div className="studio-secondary-workspace scroll-area">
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
        </div>
      )}

      <footer className="footer-bar mono">
        <span>
          {engineStatus?.active && engineStatus.idleStandby
            ? 'DSP Ready · Bluetooth Battery Sleep'
            : engineStatus?.active && engineStatus.mode === 'passthrough'
              ? 'WASAPI Pass-Through · Live DSP'
              : apoStatus?.activeOnDefaultDevice && apoStatus.telemetryActive
                ? 'GFX APO · Real-Time Engine'
                : isTauri
                  ? 'WASAPI Loopback Telemetry'
                  : 'Preview Mode (Mock Gateway)'}
        </span>
        <span>
          {((engineStatus?.sampleRateHz ?? apoStatus?.sampleRateHz ?? 48000) / 1000).toFixed(0)} kHz
          · 32-bit Float
        </span>
      </footer>
    </main>
  );
}
