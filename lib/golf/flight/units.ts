export function yardsToFeet(yards: number | null): number | null {
  return yards === null || !Number.isFinite(yards) ? null : yards * 3;
}

export function metersToFeet(meters: number | null): number | null {
  return meters === null || !Number.isFinite(meters) ? null : meters * 3.28084;
}

export function yardsToMeters(yards: number): number {
  return yards * 0.9144;
}
