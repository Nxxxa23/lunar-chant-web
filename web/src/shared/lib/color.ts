export function normalizeColorInput(value: string) {
  const normalized = value.startsWith('#') ? value : `#${value}`

  if (/^#[0-9a-fA-F]{6}$/.test(normalized)) {
    return normalized.toLowerCase()
  }

  return null
}
