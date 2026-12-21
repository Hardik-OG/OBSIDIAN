export const WEIGHT_WHEEL_STEP_KG = 0.5;
export const WEIGHT_WHEEL_MAX_KG = 300;
export const WEIGHT_WHEEL_VALUES = Array.from({ length: WEIGHT_WHEEL_MAX_KG / WEIGHT_WHEEL_STEP_KG + 1 }, (_, index) => index * WEIGHT_WHEEL_STEP_KG);

export function weightWheelIndex(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(WEIGHT_WHEEL_VALUES.length - 1, Math.round(value / WEIGHT_WHEEL_STEP_KG)));
}

export function weightAtWheelIndex(index: number): number {
  const safeIndex = Math.max(0, Math.min(WEIGHT_WHEEL_VALUES.length - 1, Math.round(index)));
  return WEIGHT_WHEEL_VALUES[safeIndex];
}

export function formatWheelWeight(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}
