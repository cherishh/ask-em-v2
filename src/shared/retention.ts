export const defaultLimit = 3
export const maxLimit = 99

export function parseLimit(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= maxLimit
    ? value
    : defaultLimit
}
