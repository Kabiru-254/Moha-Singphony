// One clock for the whole room. Phones and laptops can be minutes apart, so
// anything compared between devices uses Firebase server time instead.
let offset = 0;

export function setServerOffset(value: unknown): void {
  const next = Number(value);
  offset = Number.isFinite(next) ? next : 0;
}

export function serverNow(): number {
  return Date.now() + offset;
}

export function toServerTime(localTime: number): number {
  return localTime + offset;
}

export function toLocalTime(serverTime: number): number {
  return serverTime - offset;
}
