export function displayName(value: string) {
  return value.replace(/[-_]+/g, ' ').replace(/\b\w/g, (initial) => initial.toUpperCase());
}
