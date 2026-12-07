function parseURL(value: string): URL | null {
  try { return new URL(value) } catch { return null }
}

export function isAppDocument(value: string, entry: string): boolean {
  const url = parseURL(value)
  if (!url) return false
  url.hash = ''
  return url.href === entry
}

export function isWebURL(value: string): boolean {
  const url = parseURL(value)
  return !!url && (url.protocol === 'https:' || url.protocol === 'http:') && !url.username && !url.password
}

export function canNavigateGuest(value: string, local: boolean): boolean {
  if (!local) return isWebURL(value)
  const url = parseURL(value)
  return !!url && url.protocol === 'safu-file:' && url.hostname === 'root' && !url.port && !url.username && !url.password
}
