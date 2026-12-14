export type ActiveSection = 'top' | 'drop' | 'lookbook' | 'fit-builder' | 'story';

export interface SectionOffset {
  id: ActiveSection;
  top: number;
}

export function normalizeTargetId(hrefOrId: string): string {
  return hrefOrId.replace(/^[./#]+/, '').trim();
}

export function formatStatementBanner(parts: string[]): string {
  return parts.join('     /     ');
}

export function getActiveSectionId(
  scrollY: number,
  sections: SectionOffset[],
  offsetThreshold = 220
): ActiveSection {
  const triggerY = scrollY + offsetThreshold;
  let current: ActiveSection = 'top';
  for (const section of sections) {
    if (triggerY >= section.top) {
      current = section.id;
    }
  }
  return current;
}

export function scrollToSection(
  targetId: string,
  doc: Document = document
): boolean {
  const normalized = normalizeTargetId(targetId);
  if (!normalized) return false;
  const el = doc.getElementById(normalized);
  if (!el) return false;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  return true;
}

export function getCardRevealDelay(
  index: number,
  columnsPerRow: number,
  baseDelay = 0.14,
  stepSeconds = 0.3
): number {
  const safeCols = Math.max(1, Math.floor(columnsPerRow));
  const positionInRow = safeCols === 1 ? 0 : index % safeCols;
  return Number((baseDelay + positionInRow * stepSeconds).toFixed(2));
}

export function getSequentialScrollRange(
  index: number,
  total: number
): [number, number] {
  if (index <= 0 || total <= 1) return [0, 0.08];
  const step = 0.82 / (total - 1);
  const start = Number((0.06 + (index - 1) * step).toFixed(3));
  const end = Number(Math.min(0.96, start + step * 0.92).toFixed(3));
  return [start, end];
}

export function shouldCloseMenuOnScroll(
  openScrollY: number,
  currentScrollY: number,
  thresholdPx = 6
): boolean {
  return Math.abs(currentScrollY - openScrollY) > thresholdPx;
}

