/** The color new projects start with. */
export const DEFAULT_PROJECT_COLOR = '#668a6b'

/** Preset project colors, mid-tone so the dots read on light and dark surfaces. */
export const PROJECT_COLORS = [
  { key: 'sage', value: DEFAULT_PROJECT_COLOR },
  { key: 'green', value: '#2e7d32' },
  { key: 'teal', value: '#00838f' },
  { key: 'blue', value: '#1565c0' },
  { key: 'indigo', value: '#3949ab' },
  { key: 'purple', value: '#6a1b9a' },
  { key: 'pink', value: '#ad1457' },
  { key: 'red', value: '#c62828' },
  { key: 'terracotta', value: '#c75b39' },
  { key: 'amber', value: '#b7791f' },
  { key: 'brown', value: '#6d4c41' },
  { key: 'slate', value: '#607d8b' },
] as const satisfies ReadonlyArray<{ key: string; value: string }>

/** A preset's key; its name, for screen readers and the "Selected" line, is `catalog.colors.presets.<key>`. */
export type ProjectColorKey = (typeof PROJECT_COLORS)[number]['key']

/** The preset matching `color` (ignoring case), or undefined when it is a custom color. */
export function presetProjectColor(color: string) {
  const value = color.toLowerCase()
  return PROJECT_COLORS.find((preset) => preset.value === value)
}
