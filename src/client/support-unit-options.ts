const SUPPORT_QUICK_UNIT_COUNTS = [2, 5, 10, 20, 30, 50, 100, 200, 250, 300, 400, 500] as const;

export function supportQuickUnitCounts(minUnits: number, maxUnits: number): number[] {
  return SUPPORT_QUICK_UNIT_COUNTS.filter((units) => units >= minUnits && units <= maxUnits);
}
