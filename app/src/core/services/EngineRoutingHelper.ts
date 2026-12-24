import type {
  ApoStatusDto,
  AudioDeviceDto,
  CaptureDeviceDto,
  EngineStatusDto,
} from '../models/AudioTypes';

const VIRTUAL_CABLE_PATTERN = /\b(vb-audio|vb-cable|cable input|cable output|virtual cable)\b/i;

export type EnginePillVariant = 'live' | 'sleep' | 'standby';

export interface EnginePillState {
  readonly variant: EnginePillVariant;
  readonly label: string;
}

/**
 * Pure helper encapsulating WASAPI Pass-Through device selection,
 * virtual-cable feedback loop filtering, header device resolution,
 * and status pill state mapping.
 */
export class EngineRoutingHelper {
  static isVirtualCableName(name: string): boolean {
    return VIRTUAL_CABLE_PATTERN.test(name);
  }

  static filterPhysicalRenderDevices(devices: readonly AudioDeviceDto[]): AudioDeviceDto[] {
    return devices.filter((device) => !EngineRoutingHelper.isVirtualCableName(device.name));
  }

  /**
   * Returns physical render devices for the eqMac-style main output selector,
   * falling back to all devices only when no physical endpoints exist.
   */
  static getHeaderOutputDevices(devices: readonly AudioDeviceDto[]): AudioDeviceDto[] {
    const physical = EngineRoutingHelper.filterPhysicalRenderDevices(devices);
    return physical.length > 0 ? physical : [...devices];
  }

  static resolveSelectedOutputId(
    headerDevices: readonly AudioDeviceDto[],
    engineStatus: EngineStatusDto | null,
    selectedDeviceId: string,
  ): string {
    if (
      engineStatus?.active &&
      engineStatus.renderDeviceId &&
      headerDevices.some((d) => d.id === engineStatus.renderDeviceId)
    ) {
      return engineStatus.renderDeviceId;
    }

    if (selectedDeviceId && headerDevices.some((d) => d.id === selectedDeviceId)) {
      return selectedDeviceId;
    }

    const defaultDevice = headerDevices.find((d) => d.isDefault) ?? headerDevices[0];
    return defaultDevice?.id ?? '';
  }

  static getStatusPillState(
    engineStatus: EngineStatusDto | null,
    apoStatus: ApoStatusDto | null,
  ): EnginePillState {
    if (engineStatus?.active && engineStatus.idleStandby) {
      return { variant: 'sleep', label: 'DSP Ready · BT Sleep' };
    }
    if (engineStatus?.active && engineStatus.mode === 'passthrough') {
      return { variant: 'live', label: 'DSP Live · Pass-Through' };
    }
    if (apoStatus?.activeOnDefaultDevice && apoStatus.telemetryActive) {
      return { variant: 'live', label: 'APO Active' };
    }
    return { variant: 'standby', label: 'DSP Standby' };
  }

  static pickDefaultCaptureDevice(devices: readonly CaptureDeviceDto[]): CaptureDeviceDto | null {
    return devices.find((d) => d.isVirtualCable) ?? devices[0] ?? null;
  }

  static pickDefaultPhysicalRenderDevice(
    devices: readonly AudioDeviceDto[],
  ): AudioDeviceDto | null {
    const physical = EngineRoutingHelper.filterPhysicalRenderDevices(devices);
    return physical.find((d) => d.isDefault) ?? physical[0] ?? null;
  }

  static formatRouteLabel(status: EngineStatusDto): string | null {
    if (!status.captureDeviceName || !status.renderDeviceName) {
      return null;
    }
    const shortCap = EngineRoutingHelper.shortenDeviceName(status.captureDeviceName);
    const shortRen = EngineRoutingHelper.shortenDeviceName(status.renderDeviceName);
    return `${shortCap} → ${shortRen}`;
  }

  static shortenDeviceName(name: string): string {
    const clean = name.replace(/\s*\(VB-Audio Virtual Cable\)/i, '').trim();
    return clean.length > 26 ? `${clean.slice(0, 25)}…` : clean;
  }
}
