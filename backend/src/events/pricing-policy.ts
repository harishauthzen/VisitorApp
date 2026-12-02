export function getPriceIncreasePercent(
  totalCapacity: number,
  bookedCapacity: number,
): number {
  if (totalCapacity <= 0) return 0;

  const remainingPercent = Math.max(
    0,
    ((totalCapacity - bookedCapacity) / totalCapacity) * 100,
  );

  if (remainingPercent === 0) return 0;
  if (remainingPercent < 10) return 15;
  if (remainingPercent < 25) return 10;
  if (remainingPercent < 50) return 5;
  return 0;
}

export function getFinalUnitPrice(basePrice: number, increasePercent: number): number {
  return Math.round(basePrice * (1 + increasePercent / 100) * 100) / 100;
}
