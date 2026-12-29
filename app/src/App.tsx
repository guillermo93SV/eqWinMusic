import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DownloadCloud, Info, X } from 'lucide-react';
import { AppMixerView } from './components/AppMixerView';
import { HeaderBar, type WorkspaceView } from './components/HeaderBar';
import { MasterOutputVisualizer } from './components/MasterOutputVisualizer';
import { PresetBar } from './components/PresetBar';
import { RackModuleEditor } from './components/RackModuleEditor';
import { SystemInfoDialog } from './components/SystemInfoDialog';
import { VerticalSignalRack } from './components/VerticalSignalRack';
import { WhatsNewDialog, type WhatsNewModalMode } from './components/WhatsNewDialog';
import { FrequencyResponseCalculator } from './core/dsp/FrequencyResponseCalculator';
import { OutputMeterMath } from './core/dsp/OutputMeterMath';
import { AudioGatewayFactory } from './core/gateways/AudioGatewayFactory';
import type {
  ApoStatusDto,
  AppSessionDto,
  AudioDeviceDto,
  CaptureDeviceDto,
  EngineStatusDto,
  EqBandDto,
  EqMode,
  MasterVolumeDto,
  PresetDto,
} from './core/models/AudioTypes';
import { isAuxPassFilterBand } from './core/models/EqModeTemplates';
import { EqProfileModel } from './core/models/EqProfileModel';
import {
  SignalRackModel,
  type RackModuleId,
  type SignalStageId,
} from './core/models/SignalRackModel';
import { AbCompareController, type CompareSlot } from './core/services/AbCompareController';
import { EngineRoutingHelper } from './core/services/EngineRoutingHelper';
import { LiveSpectrumController } from './core/services/LiveSpectrumController';
import { PresetImportExportService } from './core/services/PresetImportExportService';
import { PresetService } from './core/services/PresetService';
import { ReleaseNotesService } from './core/services/ReleaseNotesService';
import {
  APP_VERSION,
  UpdateService,
  type UpdateCheckResult,
} from './core/services/UpdateService';

const NARROW_MEDIA_QUERY = '(max-width: 839px)';

export function App() {
  const isTauri = AudioGatewayFactory.isTauriRuntime();
  const gateway = useMemo(() => AudioGatewayFactory.create(), []);
  const presetService = useMemo(() => new PresetService(gateway), [gateway]);
  const updateService = useMemo(() => new UpdateService(), []);
  const releaseNotesService = useMemo(() => new ReleaseNotesService(), []);
  const currentReleaseEntry = useMemo(
    () => releaseNotesService.getEntryForVersion(APP_VERSION),
    [releaseNotesService],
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
  const [expandedNarrowModuleId, setExpandedNarrowModuleId] = useState<RackModuleId | null>(null);
  const [hoveredModuleId, setHoveredModuleId] = useState<RackModuleId | null>(null);
  const [hoveredStageId, setHoveredStageId] = useState<SignalStageId | null>(null);
  const [linkedPresetIdForDevice, setLinkedPresetIdForDevice] = useState<string | null>(null);
  const [clipLatched, setClipLatched] = useState(false);
  const [infoDialogOpen, setInfoDialogOpen] = useState(false);
  const [outputPeakDbfs, setOutputPeakDbfs] = useState<number>(-60);
  const [activeCompareSlot, setActiveCompareSlot] = useState<CompareSlot>('A');
  const [compareHasDiff, setCompareHasDiff] = useState(false);
  const [updateChecking, setUpdateChecking] = useState(false);
  const [updateInstalling, setUpdateInstalling] = useState(false);
  const [updateProgressPct, setUpdateProgressPct] = useState<number | null>(null);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);
  const [whatsNewMode, setWhatsNewMode] = useState<WhatsNewModalMode>('whats-new');
  const [isNarrowLayout, setIsNarrowLayout] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia(NARROW_MEDIA_QUERY).matches : false,
  );

  const persistTimerRef = useRef<number | null>(null);
  const lastAppliedJsonRef = useRef<string>('');
  const rememberedEqBandIdsRef = useRef<Set<string> | null>(null);
  const abControllerRef = useRef<AbCompareController>(
    new AbCompareController(EqProfileModel.createDefault('advanced').toDto()),
  );

  const commitProfile = useCallback(
    (next: EqProfileModel) => {
      setProfile(next);
      const nextDto = next.toDto();
      abControllerRef.current.updateActive(nextDto);
      setCompareHasDiff(abControllerRef.current.hasDifference());

      if (persistTimerRef.current !== null) {
        window.clearTimeout(persistTimerRef.current);
      }
      persistTimerRef.current = window.setTimeout(() => {
        lastAppliedJsonRef.current = JSON.stringify(nextDto);
        void gateway.applyDspState(nextDto);
      }, 24);
    },
    [gateway],
  );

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
      abControllerRef.current.resetBoth(loadedProfile.toDto());
      setActiveCompareSlot('A');
      setCompareHasDiff(false);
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
        const externalModel = EqProfileModel.fromDto(externalDto);
        abControllerRef.current.updateActive(externalModel.toDto());
        setCompareHasDiff(abControllerRef.current.hasDifference());
        setProfile(externalModel);
      });

      const unsubEngine = await gateway.subscribeToEngineStatusChanged((nextStatus) => {
        if (!active) return;
        setEngineStatus(nextStatus);
        if (nextStatus.active && nextStatus.renderDeviceId) {
          setSelectedDeviceId(nextStatus.renderDeviceId);
        }
      });

      const unsubVolume = await gateway.subscribeToMasterVolumeChanged((nextVol) => {
        if (!active) return;
        setMasterVolume(nextVol);
      });

      if (!active) {
        unsubDevices();
        unsubDsp();
        unsubEngine();
        unsubVolume();
        spectrumController.stop();
        return;
      }
      unsubs.push(unsubDevices, unsubDsp, unsubEngine, unsubVolume);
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

  // Low-rate (6 Hz) output peak sampling for VerticalSignalRack OUT terminal & cable energy
  useEffect(() => {
    const timer = window.setInterval(() => {
      const snap = spectrumController.getSnapshot();
      const maxPeak = Math.max(snap.peakLeft, snap.peakRight);
      const nextDb = OutputMeterMath.linearPeakToDbfs(maxPeak);
      setOutputPeakDbfs((prev) => (Math.abs(prev - nextDb) >= 0.4 ? nextDb : prev));
    }, 170);
    return () => window.clearInterval(timer);
  }, [spectrumController]);

  // Automatically greet user once with "What's New" pop-up right after installing a new version
  useEffect(() => {
    if (!isTauri) return;
    if (!releaseNotesService.shouldShowWhatsNew(APP_VERSION)) return;
    const timer = window.setTimeout(() => {
      setWhatsNewMode('whats-new');
      setWhatsNewOpen(true);
    }, 450);
    return () => window.clearTimeout(timer);
  }, [isTauri, releaseNotesService]);

  // Quiet background update check (3s after launch so startup remains instant)
  useEffect(() => {
    if (!isTauri) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void updateService.checkForUpdate().then((res) => {
        if (cancelled) return;
        setUpdateResult(res);
        if (
          res.available &&
          res.version &&
          releaseNotesService.shouldPromptRemoteUpdate(res.version)
        ) {
          releaseNotesService.markRemoteUpdatePrompted(res.version);
          setWhatsNewMode('update-available');
          setWhatsNewOpen(true);
        }
      });
    }, 3000);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [isTauri, updateService, releaseNotesService]);

  const handleCloseWhatsNew = useCallback(() => {
    setWhatsNewOpen(false);
    if (whatsNewMode === 'whats-new') {
      releaseNotesService.markVersionSeen(APP_VERSION);
    }
  }, [whatsNewMode, releaseNotesService]);

  const handleCheckForUpdates = useCallback(async () => {
    setUpdateChecking(true);
    try {
      const res = await updateService.checkForUpdate();
      setUpdateResult(res);
      if (res.available && res.version) {
        setUpdateBannerDismissed(false);
        setInfoDialogOpen(false);
        setWhatsNewMode('update-available');
        setWhatsNewOpen(true);
      }
    } finally {
      setUpdateChecking(false);
    }
  }, [updateService]);

  const handleInstallUpdate = useCallback(async () => {
    if (!updateResult?.install || updateInstalling) return;
    setUpdateInstalling(true);
    setUpdateProgressPct(0);
    try {
      await updateResult.install((progress) => {
        setUpdateProgressPct(progress.percent);
      });
    } finally {
      setUpdateInstalling(false);
    }
  }, [updateResult, updateInstalling]);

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

  const handleToggleLowLatency = async (enabled: boolean) => {
    const nextStatus = await gateway.setLowLatencyMode(enabled);
    setEngineStatus(nextStatus);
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

  const handleSelectCaptureDevice = async (captureDeviceId: string) => {
    if (!captureDeviceId) return;
    const nextStatus = await gateway.startPassthroughEngine(
      captureDeviceId,
      resolvedDeviceId || null,
    );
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
    if (moduleId === 'stereo') {
      commitProfile(profile.withStereoStage({ enabled: !profile.stereoStage.enabled }));
      return;
    }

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
        const shouldEnable = restoreIds ? restoreIds.has(b.id) : !isAuxPassFilterBand(dto);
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
  };

  const handleSavePreset = async (name: string) => {
    const saved = await presetService.saveUserPreset(name, profile);
    setPresets(await presetService.listAllPresets());
    commitProfile(profile.applyPreset(saved));
  };

  const handleUpdatePreset = async (existing: PresetDto) => {
    const updated = await presetService.updateUserPreset(existing, profile);
    setPresets(await presetService.listAllPresets());
    commitProfile(profile.applyPreset(updated));
  };

  const handleRenamePreset = async (existing: PresetDto, newName: string) => {
    const renamed = await presetService.renameUserPreset(existing, newName);
    setPresets(await presetService.listAllPresets());
    if (profile.activePresetId === existing.id) {
      commitProfile(
        EqProfileModel.fromDto({
          ...profile.toDto(),
          activePresetId: renamed.id,
        }),
      );
    }
  };

  const handleDeletePreset = async (presetId: string) => {
    await presetService.deleteUserPreset(presetId);
    setPresets(await presetService.listAllPresets());
    if (linkedPresetIdForDevice === presetId) {
      setLinkedPresetIdForDevice(null);
    }
    if (profile.activePresetId === presetId) {
      commitProfile(
        EqProfileModel.fromDto({
          ...profile.toDto(),
          activePresetId: null,
        }),
      );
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

  const handleSwitchCompareSlot = (slot: CompareSlot) => {
    if (slot === abControllerRef.current.getActiveSlot()) return;
    const nextDto = abControllerRef.current.switchSlot(slot);
    setActiveCompareSlot(slot);
    setCompareHasDiff(abControllerRef.current.hasDifference());
    const nextModel = EqProfileModel.fromDto(nextDto);
    setProfile(nextModel);
    lastAppliedJsonRef.current = JSON.stringify(nextDto);
    void gateway.applyDspState(nextDto);
  };

  const handleCopyCompareSlot = () => {
    abControllerRef.current.copyActiveToOther();
    setCompareHasDiff(abControllerRef.current.hasDifference());
  };

  const handleExportCurrentPreset = () => {
    const exportDto: PresetDto = activePreset
      ? {
          ...activePreset,
          mode: profile.mode,
          preampDb: profile.preampDb,
          bands: profile.bands.map((b) => b.toDto()),
          epicenter: { ...profile.epicenter },
          inputLeveler: { ...profile.inputLeveler },
          autoLoudness: { ...profile.autoLoudness },
          stereoStage: { ...profile.stereoStage },
          limiterEnabled: profile.limiterEnabled,
          balance: profile.balance,
        }
      : {
          id: `export-${Date.now().toString(36)}`,
          name: 'eqWinMusic Custom Rack',
          category: 'user',
          mode: profile.mode,
          preampDb: profile.preampDb,
          bands: profile.bands.map((b) => b.toDto()),
          deviceId: null,
          epicenter: { ...profile.epicenter },
          inputLeveler: { ...profile.inputLeveler },
          autoLoudness: { ...profile.autoLoudness },
          stereoStage: { ...profile.stereoStage },
          limiterEnabled: profile.limiterEnabled,
          balance: profile.balance,
        };
    PresetImportExportService.downloadPresetAsJson(exportDto);
  };

  const handleImportPresetFile = async (content: string, fileName: string) => {
    const parsed = PresetImportExportService.parseImportedText(content, fileName);
    const saved = await presetService.importUserPreset(parsed);
    setPresets(await presetService.listAllPresets());
    commitProfile(profile.applyPreset(saved));
  };

  const bandDtos = useMemo(() => profile.bands.map((b) => b.toDto()), [profile.bands]);
  const hpfBand = useMemo(() => profile.getAuxPassFilter('low').toDto(), [profile]);
  const lpfBand = useMemo(() => profile.getAuxPassFilter('high').toDto(), [profile]);
  const suggestedPreampDb = useMemo(
    () => profile.calculateAutoPreampDb(calculator),
    [profile, calculator],
  );
  const eqPeakBoostDb = Math.abs(suggestedPreampDb);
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
  const outputDeviceName =
    currentDevice?.name ?? engineStatus?.renderDeviceName ?? 'System Output';

  const resolvedCaptureId =
    engineStatus?.captureDeviceId ??
    EngineRoutingHelper.pickDefaultCaptureDevice(captureDevices)?.id ??
    '';

  const rackSnapshot = useMemo(
    () =>
      SignalRackModel.buildSnapshot({
        profile,
        engineStatus,
        outputPeakDbfs,
        eqPeakBoostDb,
      }),
    [profile, engineStatus, outputPeakDbfs, eqPeakBoostDb],
  );

  const handleToggleNarrowModule = useCallback((moduleId: RackModuleId) => {
    setSelectedModuleId(moduleId);
    setExpandedNarrowModuleId((prev) => (prev === moduleId ? null : moduleId));
  }, []);

  const highlightedStage: SignalStageId | null =
    hoveredStageId ??
    hoveredModuleId ??
    (isNarrowLayout ? expandedNarrowModuleId : selectedModuleId);

  const activePreset = useMemo(
    () => presets.find((p) => p.id === profile.activePresetId) ?? null,
    [presets, profile.activePresetId],
  );
  const isPresetModified = useMemo(
    () => PresetService.isProfileModified(profile, activePreset),
    [profile, activePreset],
  );

  const presetStrip = (
    <PresetBar
      presets={presets}
      activePresetId={profile.activePresetId}
      isModified={isPresetModified}
      currentDevice={currentDevice}
      linkedPresetIdForDevice={linkedPresetIdForDevice}
      activeCompareSlot={activeCompareSlot}
      compareHasDiff={compareHasDiff}
      onSwitchCompareSlot={handleSwitchCompareSlot}
      onCopyCompareSlot={handleCopyCompareSlot}
      onApplyPreset={handleApplyPreset}
      onUpdatePreset={(preset) => void handleUpdatePreset(preset)}
      onSavePresetAs={(name) => void handleSavePreset(name)}
      onRenamePreset={(preset, newName) => void handleRenamePreset(preset, newName)}
      onDeletePreset={(id) => void handleDeletePreset(id)}
      onToggleSuperPreset={(p) => void handleToggleSuperPreset(p)}
      onExportCurrentPreset={handleExportCurrentPreset}
      onImportPresetFile={handleImportPresetFile}
    />
  );

  const masterVisualizer = (
    <MasterOutputVisualizer
      spectrumController={spectrumController}
      bands={bandDtos}
      preampDb={profile.preampDb}
      suggestedPreampDb={suggestedPreampDb}
      eqPeakBoostDb={eqPeakBoostDb}
      epicenter={profile.epicenter}
      stereoStage={profile.stereoStage}
      autoLoudness={profile.autoLoudness}
      inputLevelerEnabled={profile.inputLeveler.enabled}
      inputLevelerGainDb={engineStatus?.inputLevelerGainDb ?? 0}
      limiterEnabled={profile.limiterEnabled}
      limiterCeilingDb={profile.limiterCeilingDb}
      limiterGainReductionDb={engineStatus?.limiterGainReductionDb ?? 0}
      engineActive={isEngineActive}
      bypass={profile.bypass}
      highlightedStage={highlightedStage}
      masterVolume={masterVolume}
      balance={profile.balance}
      clipLatched={clipLatched}
      onHoverStage={setHoveredStageId}
      onTripClip={() => setClipLatched(true)}
      onResetClip={() => setClipLatched(false)}
      onChangeMasterVolume={handleMasterVolumeChange}
      onToggleMasterMute={handleMasterMuteToggle}
      onChangeBalance={(bal) => commitProfile(profile.withBalance(bal))}
      onChangePreampDb={(db) => commitProfile(profile.withPreampDb(db))}
      onToggleLimiter={() => commitProfile(profile.withLimiterEnabled(!profile.limiterEnabled))}
      onChangeLimiterCeilingDb={(db) =>
        commitProfile(profile.withLimiterCeilingDb(db).withLimiterEnabled(true))
      }
      onApplyAutoPreamp={() => commitProfile(profile.withPreampDb(suggestedPreampDb))}
      onChangeAutoLoudness={(patch) => commitProfile(profile.withAutoLoudness(patch))}
    />
  );

  const renderModuleEditor = (moduleId: RackModuleId, inline: boolean) => (
    <RackModuleEditor
      selectedModuleId={moduleId}
      eqMode={profile.mode}
      bands={bandDtos}
      hpfBand={hpfBand}
      lpfBand={lpfBand}
      epicenter={profile.epicenter}
      inputLeveler={profile.inputLeveler}
      stereoStage={profile.stereoStage}
      inputRmsDbfs={engineStatus?.inputRmsDbfs ?? -60}
      inputLevelerGainDb={engineStatus?.inputLevelerGainDb ?? 0}
      epicenterGrDb={engineStatus?.epicenterGrDb ?? 0}
      bypass={profile.bypass}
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
      onChangeStereoStage={(patch) => commitProfile(profile.withStereoStage(patch))}
    />
  );

  const showUpdateBanner = Boolean(updateResult?.available && !updateBannerDismissed);

  return (
    <main className={`studio-shell ${profile.bypass ? 'popover-shell--bypassed' : ''}`}>
      <HeaderBar
        inputTerminal={rackSnapshot.inputTerminal}
        devices={devices}
        captureDevices={captureDevices}
        selectedCaptureId={resolvedCaptureId}
        selectedDeviceId={resolvedDeviceId}
        enabled={!profile.bypass}
        apoStatus={apoStatus}
        engineStatus={engineStatus}
        autostartEnabled={autostartEnabled}
        isTauri={isTauri}
        workspaceView={workspaceView}
        onSelectWorkspaceView={setWorkspaceView}
        onSelectCaptureDevice={(id) => void handleSelectCaptureDevice(id)}
        onSelectDevice={(id) => void handleSelectDevice(id)}
        onToggleEnabled={() => commitProfile(profile.withBypass(!profile.bypass))}
        onToggleAutostart={handleToggleAutostart}
        onToggleLowLatency={handleToggleLowLatency}
        onStartPassthrough={handleStartPassthrough}
        onStopPassthrough={handleStopPassthrough}
        onHideToTray={() => void gateway.hideToTray()}
        onStartDrag={() => void gateway.startWindowDrag()}
      />

      {showUpdateBanner && updateResult?.version && (
        <div className="update-banner" role="status" aria-live="polite">
          <div className="update-banner-left">
            <DownloadCloud size={13} aria-hidden="true" />
            <span className="mono">
              <strong>v{updateResult.version}</strong> available
              {updateInstalling && updateProgressPct !== null
                ? ` · Downloading ${updateProgressPct}%`
                : ' · Ready to install'}
            </span>
            {updateInstalling && updateProgressPct !== null && (
              <div className="update-progress-track" aria-hidden="true">
                <div
                  className="update-progress-fill"
                  style={{ width: `${updateProgressPct}%` }}
                />
              </div>
            )}
          </div>
          <div className="update-banner-actions">
            <button
              type="button"
              className="mini-badge-btn"
              onClick={() => {
                setWhatsNewMode('update-available');
                setWhatsNewOpen(true);
              }}
            >
              <span>Novedades</span>
            </button>
            <button
              type="button"
              className="mini-badge-btn mini-badge-btn--active"
              disabled={updateInstalling}
              onClick={() => void handleInstallUpdate()}
            >
              <span>{updateInstalling ? 'Updating…' : 'Update & Restart'}</span>
            </button>
            <button
              type="button"
              className="icon-btn icon-btn--xs"
              aria-label="Dismiss update notification"
              onClick={() => setUpdateBannerDismissed(true)}
            >
              <X size={11} aria-hidden="true" />
            </button>
          </div>
        </div>
      )}

      {workspaceView === 'rack' && (
        <div className="studio-workspace">
          {isNarrowLayout ? (
            <div className="studio-narrow-stack scroll-area">
              {presetStrip}
              <div className="studio-narrow-viz">{masterVisualizer}</div>
              <VerticalSignalRack
                snapshot={rackSnapshot}
                selectedModuleId={selectedModuleId}
                expandedModuleId={expandedNarrowModuleId}
                accordionMode
                hoveredModuleId={hoveredModuleId}
                onSelectModule={handleToggleNarrowModule}
                onCollapseAll={() => setExpandedNarrowModuleId(null)}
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

              <div className="studio-right-column">
                {presetStrip}
                {masterVisualizer}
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

      <footer className="footer-bar mono">
        <span>
          {engineStatus?.active && engineStatus.idleStandby
            ? 'Bluetooth Battery Standby'
            : engineStatus?.active && engineStatus.mode === 'passthrough'
              ? EngineRoutingHelper.formatRouteLabel(engineStatus)
              : isTauri
                ? outputDeviceName
                : 'Preview Mode'}
        </span>

        <div className="footer-right">
          <span>
            {((engineStatus?.sampleRateHz ?? apoStatus?.sampleRateHz ?? 48000) / 1000).toFixed(0)}{' '}
            kHz · 32-bit Float
          </span>
          <button
            type="button"
            className="footer-info-btn"
            aria-label="Open about and technical diagnostics"
            onClick={() => setInfoDialogOpen(true)}
          >
            <Info size={12} aria-hidden="true" />
            <span>Info</span>
          </button>
        </div>
      </footer>

      <SystemInfoDialog
        open={infoDialogOpen}
        apoStatus={apoStatus}
        engineStatus={engineStatus}
        outputDeviceName={outputDeviceName}
        isTauri={isTauri}
        updateState={{
          checking: updateChecking,
          installing: updateInstalling,
          progressPct: updateProgressPct,
          result: updateResult,
        }}
        onCheckForUpdates={() => void handleCheckForUpdates()}
        onInstallUpdate={() => void handleInstallUpdate()}
        onOpenWhatsNew={() => {
          setInfoDialogOpen(false);
          setWhatsNewMode('whats-new');
          setWhatsNewOpen(true);
        }}
        onClose={() => setInfoDialogOpen(false)}
      />

      <WhatsNewDialog
        open={whatsNewOpen}
        mode={whatsNewMode}
        entry={currentReleaseEntry}
        remoteVersion={updateResult?.version}
        remoteBullets={releaseNotesService.parseRemoteNotes(updateResult?.notes)}
        installing={updateInstalling}
        progressPct={updateProgressPct}
        onInstallUpdate={updateResult?.install ? () => void handleInstallUpdate() : undefined}
        onClose={handleCloseWhatsNew}
      />
    </main>
  );
}
