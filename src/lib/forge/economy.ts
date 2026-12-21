export const CLOUD_USD_PER_HOUR = 0.8;
export const PLATFORM_FEE = 0.2;

export function deskQuote(hours: number): { cloud: number; fee: number; saved: number } {
  const safe = Number.isFinite(hours) && hours > 0 ? hours : 0;
  const cloud = Math.round(safe * CLOUD_USD_PER_HOUR * 100) / 100;
  const fee = Math.round(cloud * PLATFORM_FEE * 100) / 100;
  const saved = Math.round((cloud - fee) * 100) / 100;
  return { cloud, fee, saved };
}
