/** Round ticks from 0 to at least `max`, `wanted` steps at most: 1, 2, 2.5 or 5 times a power of ten apart. */
export function ticks(max: number, wanted = 5): number[] {
  if (max <= 0) return [0, 1];
  const rough = max / wanted;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((candidate) => candidate * wanted >= max - 1e-9)!;
  const count = Math.ceil(max / step - 1e-9);
  return Array.from({ length: count + 1 }, (_, index) => Number((index * step).toPrecision(6)));
}
