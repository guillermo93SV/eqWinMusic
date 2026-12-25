export type AudioDeviceType =
  | 'headphones'
  | 'speakers'
  | 'bluetooth'
  | 'hdmi'
  | 'usb'
  | 'unknown';

export interface AudioDeviceDto {
  id: string;
  name: string;
  isDefault: boolean;
  deviceType: AudioDeviceType;
}

export interface CaptureDeviceDto {
  id: string;
  name: string;
  isVirtualCable: boolean;
}

export interface AppSessionDto {
  id: string;
  pid: number;
  name: string;
  volume: number;
  muted: boolean;
  peakLevel: number;
}

export interface MasterVolumeDto {
  level: number;
  muted: boolean;
}

export type SharedMemoryMode = 'global' | 'local' | 'memory';

export interface ApoStatusDto {
  dllRegistered: boolean;
  activeOnDefaultDevice: boolean;
  sharedMemoryMode: SharedMemoryMode;
  telemetryActive: boolean;
  sampleRateHz: number;
  peakLeft: number;
  peakRight: number;
}

export type EngineMode = 'passthrough' | 'apo' | 'standby';

export interface EngineStatusDto {
  active: boolean;
  mode: EngineMode;
  captureDeviceId: string | null;
  captureDeviceName: string | null;
  renderDeviceId: string | null;
  renderDeviceName: string | null;
  sampleRateHz: number;
  limiterGainReductionDb: number;
  epicenterGrDb?: number;
  inputRmsDbfs?: number;
  inputLevelerGainDb?: number;
  lastError: string | null;
  idleStandby?: boolean;
  lowLatencyMode?: boolean;
  latencyMs?: number;
}

export type SpectrumSource = 'apo' | 'dsp' | 'loopback' | 'idle';

export interface SpectrumFrameDto {
  bins: number[];
  peakLeft: number;
  peakRight: number;
  source: SpectrumSource;
  sampleRateHz: number;
}

export type FilterType =
  | 'peaking'
  | 'lowShelf'
  | 'highShelf'
  | 'lowPass'
  | 'highPass'
  | 'notch'
  | 'bandPass'
  | 'allPass';

export type ChannelMask = 'both' | 'left' | 'right';

export type EqMode = 'basic' | 'advanced' | 'expert';

export interface EqBandDto {
  id: string;
  filterType: FilterType;
  frequencyHz: number;
  gainDb: number;
  qFactor: number;
  channelMask: ChannelMask;
  enabled: boolean;
}

export interface EpicenterDto {
  enabled: boolean;
  intensity: number;
  sweepHz: number;
  wide: number;
  pfmSubsonicHz: number;
  levelerEnabled?: boolean;
  outputCeilingDb?: number;
}

export type LevelerSpeed = 'gentle' | 'normal' | 'fast';

export interface InputLevelerDto {
  enabled: boolean;
  targetDbfs: number;
  maxBoostDb: number;
  speed: LevelerSpeed;
}

export interface AutoLoudnessDto {
  enabled: boolean;
  strength: number;
}

export interface StereoStageDto {
  enabled: boolean;
  width: number;
  monoBassHz: number;
  crossfeed: number;
}

export interface DspStateDto {
  bypass: boolean;
  preampDb: number;
  balance: number;
  limiterEnabled: boolean;
  limiterCeilingDb?: number;
  mode: EqMode;
  activePresetId: string | null;
  bands: EqBandDto[];
  epicenter?: EpicenterDto;
  inputLeveler?: InputLevelerDto;
  autoLoudness?: AutoLoudnessDto;
  stereoStage?: StereoStageDto;
}

export type PresetCategory = 'factory' | 'user' | 'autoeq';

export interface PresetDto {
  id: string;
  name: string;
  category: PresetCategory;
  mode: EqMode;
  preampDb: number;
  bands: EqBandDto[];
  deviceId?: string | null;
  epicenter?: EpicenterDto;
  inputLeveler?: InputLevelerDto;
  autoLoudness?: AutoLoudnessDto;
  stereoStage?: StereoStageDto;
  limiterEnabled?: boolean;
  limiterCeilingDb?: number;
  balance?: number;
}

export interface AutoEqProfileEntry {
  id: string;
  manufacturer: string;
  model: string;
  target: string;
  preampDb: number;
  bands: EqBandDto[];
}
