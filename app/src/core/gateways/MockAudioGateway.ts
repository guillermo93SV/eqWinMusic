import { AudioMath } from '../models/AudioMath';
import { EqProfileModel } from '../models/EqProfileModel';
import type {
  AppSessionDto,
  AudioDeviceDto,
  DspStateDto,
  PresetDto,
} from '../models/AudioTypes';
import type { IAudioGateway } from './IAudioGateway';

interface MockSessionSeed extends AppSessionDto {
  readonly baseActivity: number;
  readonly tempo: number;
}

/**
 * Realistic in-memory audio gateway for browser preview and unit testing.
 * Simulates Windows output endpoints, per-app sessions with animated VU meters,
 * live DSP persistence, and preset CRUD operations.
 */
export class MockAudioGateway implements IAudioGateway {
  private readonly devices: AudioDeviceDto[] = [
    {
      id: 'dev-sony-xm5',
      name: 'Sony WH-1000XM5 Stereo',
      isDefault: true,
      deviceType: 'bluetooth',
    },
    {
      id: 'dev-hd600-dac',
      name: 'Sennheiser HD 600 (USB DAC)',
      isDefault: false,
      deviceType: 'headphones',
    },
    {
      id: 'dev-studio-monitors',
      name: 'Desktop Studio Monitors (Realtek)',
      isDefault: false,
      deviceType: 'speakers',
    },
    {
      id: 'dev-lg-hdmi',
      name: 'LG UltraGear HDMI Audio',
      isDefault: false,
      deviceType: 'hdmi',
    },
  ];

  private readonly sessions: MockSessionSeed[] = [
    {
      id: 'sess-spotify',
      pid: 14208,
      name: 'Spotify',
      volume: 0.88,
      muted: false,
      peakLevel: 0.62,
      baseActivity: 0.64,
      tempo: 2.3,
    },
    {
      id: 'sess-chrome',
      pid: 9844,
      name: 'Google Chrome',
      volume: 0.72,
      muted: false,
      peakLevel: 0.36,
      baseActivity: 0.34,
      tempo: 1.7,
    },
    {
      id: 'sess-discord',
      pid: 11290,
      name: 'Discord',
      volume: 0.95,
      muted: false,
      peakLevel: 0.41,
      baseActivity: 0.28,
      tempo: 3.1,
    },
    {
      id: 'sess-cyberpunk',
      pid: 22104,
      name: 'Cyberpunk 2077',
      volume: 0.65,
      muted: false,
      peakLevel: 0.54,
      baseActivity: 0.58,
      tempo: 2.8,
    },
    {
      id: 'sess-system',
      pid: 4,
      name: 'System Sounds',
      volume: 0.5,
      muted: true,
      peakLevel: 0,
      baseActivity: 0.08,
      tempo: 1.1,
    },
  ];

  private dspState: DspStateDto;
  private userPresets: PresetDto[];

  constructor(initialPresets: PresetDto[] = []) {
    this.dspState = EqProfileModel.createDefault('advanced').toDto();
    this.userPresets = initialPresets.map((p) => structuredClone(p));
  }

  async getAudioDevices(): Promise<AudioDeviceDto[]> {
    return this.devices.map((device) => ({ ...device }));
  }

  async getAppSessions(): Promise<AppSessionDto[]> {
    const t = Date.now() / 1000;
    return this.sessions.map((session, idx) => {
      const wave =
        0.5 +
        0.3 * Math.sin(t * session.tempo + idx * 1.4) +
        0.2 * Math.sin(t * session.tempo * 2.13 + idx);
      const animatedPeak = session.muted
        ? 0
        : AudioMath.clamp(session.baseActivity * wave * session.volume * 1.18, 0.02, 0.98);
      return {
        id: session.id,
        pid: session.pid,
        name: session.name,
        volume: session.volume,
        muted: session.muted,
        peakLevel: AudioMath.round(animatedPeak, 3),
      };
    });
  }

  async setAppVolume(sessionId: string, volume: number): Promise<void> {
    const target = this.sessions.find((s) => s.id === sessionId);
    if (target) {
      target.volume = AudioMath.clamp(volume, 0, 1);
    }
  }

  async setAppMute(sessionId: string, muted: boolean): Promise<void> {
    const target = this.sessions.find((s) => s.id === sessionId);
    if (target) {
      target.muted = Boolean(muted);
    }
  }

  async getDspState(): Promise<DspStateDto> {
    return structuredClone(this.dspState);
  }

  async applyDspState(state: DspStateDto): Promise<void> {
    this.dspState = structuredClone(state);
  }

  async listPresets(): Promise<PresetDto[]> {
    return this.userPresets.map((preset) => structuredClone(preset));
  }

  async savePreset(preset: PresetDto): Promise<PresetDto> {
    const copy = structuredClone(preset);
    const existingIdx = this.userPresets.findIndex((p) => p.id === copy.id);
    if (existingIdx >= 0) {
      this.userPresets[existingIdx] = copy;
    } else {
      this.userPresets.push(copy);
    }
    return structuredClone(copy);
  }

  async deletePreset(presetId: string): Promise<void> {
    this.userPresets = this.userPresets.filter((p) => p.id !== presetId);
  }
}
