import type { AudioDeviceDto, CaptureDeviceDto, EngineStatusDto } from '../models/AudioTypes';

const VIRTUAL_CABLE_PATTERN = /\b(vb-audio|vb-cable|cable input|cable output|virtual cable)\b/i;

/**
 * Pure helper encapsulating WASAPI Pass-Through device selection,
 * virtual-cable feedback loop filtering, and route formatting.
 */
export class EngineRoutingHelper {
  static isVirtualCableName(name: string): boolean {
    return VIRTUAL_CABLE_PATTERN.test(name);
  }

  static filterPhysicalRenderDevices(devices: readonly AudioDeviceDto[]): AudioDeviceDto[] {
    return devices.filter((device) => !EngineRoutingHelper.isVirtualCableName(device.name));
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
