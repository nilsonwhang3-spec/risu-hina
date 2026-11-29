/**
 * The NovelAI v5 quota as one label everywhere (§1-135).
 *
 * `usage.percent` is the REMAINING v5 quota and goes down as v5 images are
 * made (measured: roughly 6-12 plain 832x1216 images per percent, docs/09 §2).
 * It is a separate currency from Anlas; no generation response carries it, so
 * a batch reads it before and after.
 */
export interface V5Usage {
  usagePercent: number | null; usageNegative: boolean;
  usagePurchased?: number | null; usageNextSeconds?: number | null;
}

function duration(sec: number): string {
  if (sec < 90) return `${Math.round(sec)}초`;
  if (sec < 5400) return `${Math.round(sec / 60)}분`;
  if (sec < 172800) return `${Math.round(sec / 3600)}시간`;
  return `${Math.round(sec / 86400)}일`;
}

export function v5UsageText(a: V5Usage): string {
  return `v5 남은 ${a.usagePercent ?? '?'}%`;
}

export function v5UsageTitle(a: V5Usage): string {
  const parts = [`NovelAI v5 남은 사용량 ${a.usagePercent ?? '?'}% — v5 이미지를 만들 때마다 줄어듭니다 `
    + '(일반 생성 약 6~12장에 1%). Anlas 와 별개의 한도입니다.'];
  if (typeof a.usagePurchased === 'number' && a.usagePurchased > 0) parts.push(`추가 구매분 ${a.usagePurchased}%`);
  if (typeof a.usageNextSeconds === 'number' && a.usageNextSeconds > 0) {
    parts.push(`다음 1% 회복까지 약 ${duration(a.usageNextSeconds)}`);
  }
  if (a.usageNegative) parts.push('한도를 넘었습니다');
  return parts.join(' · ');
}

/** "v5 −1%" for a batch result, or '' when unknown or nothing moved. */
export function v5UsageSpent(spent: number | null | undefined): string {
  return typeof spent === 'number' && spent !== 0 ? `v5 ${spent > 0 ? '−' : '+'}${Math.abs(spent)}%` : '';
}
