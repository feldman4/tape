export type FilterMap = { lpf: number | null; hpf: number | null }[];

export function emptyFilters(): FilterMap {
  return Array.from({ length: 12 }, () => ({ lpf: null, hpf: null }));
}

export function defaultFilters(): FilterMap {
  return Array.from({ length: 12 }, () => ({ lpf: 3, hpf: 2 }));
}

export function validFilters(value: unknown): value is FilterMap {
  const cc = (n: unknown) => n === null || (typeof n === 'number' && Number.isInteger(n) && n >= 1 && n <= 16);
  return Array.isArray(value) && value.length === 12 && value.every(item =>
    typeof item === 'object' && item !== null && cc(item.lpf) && cc(item.hpf));
}
