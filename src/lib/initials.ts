/** First letter of a name, upper-cased, for avatar and workspace badges; `?` when there is no name. */
export function initialOf(name: string | null | undefined): string {
  return (name || '?').trim().charAt(0).toUpperCase() || '?'
}
