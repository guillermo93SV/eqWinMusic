import { describe, expect, it } from 'vitest';
import type { AudioDeviceDto, CaptureDeviceDto, EngineStatusDto } from '../models/AudioTypes';
import { EngineRoutingHelper } from '../services/EngineRoutingHelper';

describe('EngineRoutingHelper', () => {
  const renderDevices: AudioDeviceDto[] = [
    {
      id: 'dev-cable-in',
      name: 'CABLE Input (VB-Audio Virtual Cable)',
      isDefault: true,
      deviceType: 'usb',
    },
    {
      id: 'dev-hts40r',
      name: 'Speakers (HT-S40R)',
      isDefault: false,
      deviceType: 'speakers',
    },
    {
      id: 'dev-headphones',
      name: 'Sennheiser HD 600',
      isDefault: false,
      deviceType: 'headphones',
    },
  ];

  const captureDevices: CaptureDeviceDto[] = [
    { id: 'cap-mic', name: 'USB Microphone', isVirtualCable: false },
    {
      id: 'cap-cable-out',
      name: 'CABLE Output (VB-Audio Virtual Cable)',
      isVirtualCable: true,
    },
  ];

  it('filters out virtual cable render devices to prevent feedback loops', () => {
    const physical = EngineRoutingHelper.filterPhysicalRenderDevices(renderDevices);
    expect(physical.map((d) => d.id)).toEqual(['dev-hts40r', 'dev-headphones']);
  });

  it('selects Virtual Cable capture and physical output defaults', () => {
    expect(EngineRoutingHelper.pickDefaultCaptureDevice(captureDevices)?.id).toBe('cap-cable-out');
    expect(EngineRoutingHelper.pickDefaultPhysicalRenderDevice(renderDevices)?.id).toBe(
      'dev-hts40r',
    );
  });

  it('formats a concise route label for the active pass-through engine', () => {
    const status: EngineStatusDto = {
      active: true,
      mode: 'passthrough',
      captureDeviceId: 'cap-cable-out',
      captureDeviceName: 'CABLE Output (VB-Audio Virtual Cable)',
      renderDeviceId: 'dev-hts40r',
      renderDeviceName: 'Speakers (HT-S40R)',
      sampleRateHz: 48000,
      limiterGainReductionDb: -2.4,
      lastError: null,
    };

    expect(EngineRoutingHelper.formatRouteLabel(status)).toBe('CABLE Output → Speakers (HT-S40R)');
  });
});
