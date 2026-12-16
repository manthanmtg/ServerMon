import type { BatteryMetric } from './MetricsContext';

export function getBatteryStatus(
  battery: Pick<BatteryMetric, 'percent' | 'isCharging' | 'acConnected' | 'timeRemaining'>
) {
  if (battery.isCharging) return 'Charging';
  // Some Linux adapters aren't detected. A positive runtime still indicates battery use.
  if (Math.round(battery.percent) === 100 && (battery.acConnected || battery.timeRemaining <= 0)) {
    return 'Fully charged';
  }
  return battery.acConnected ? 'Not charging' : 'Discharging';
}
