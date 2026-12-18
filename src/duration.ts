const UNITS: Record<string, number> = { ms: 1, s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000 };

export const parseDuration = (text: string): number => {
  const match = text.match(/^(\d+)(ms|s|m|h|d)$/);
  if (!match) throw new Error(`invalid duration: ${text} (use e.g. 500ms, 30s, 10m, 1h)`);
  return Number(match[1]) * (UNITS[match[2] as string] as number);
};
