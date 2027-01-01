import { describe, expect, it } from 'vitest';
import { getBatteryStatus } from './battery';

describe('getBatteryStatus', () => {
  it('prioritizes charging even at full charge', () => {
    expect(
      getBatteryStatus({ percent: 100, isCharging: true, acConnected: true, timeRemaining: 0 })
    ).toBe('Charging');
  });

  it('reports a rounded full battery as fully charged when plugged in or runtime is unavailable', () => {
    expect(
      getBatteryStatus({ percent: 99.5, isCharging: false, acConnected: true, timeRemaining: 30 })
    ).toBe('Fully charged');
    expect(
      getBatteryStatus({ percent: 100, isCharging: false, acConnected: false, timeRemaining: 0 })
    ).toBe('Fully charged');
  });

  it('uses remaining runtime to identify discharge when AC detection is missing', () => {
    expect(
      getBatteryStatus({ percent: 100, isCharging: false, acConnected: false, timeRemaining: 30 })
    ).toBe('Discharging');
  });

  it('distinguishes plugged-in idle from discharging below full charge', () => {
    const battery = { percent: 99.4, isCharging: false, timeRemaining: 0 };
    expect(getBatteryStatus({ ...battery, acConnected: true })).toBe('Not charging');
    expect(getBatteryStatus({ ...battery, acConnected: false })).toBe('Discharging');
  });
});
