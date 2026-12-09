// Test ids for the end-to-end specs; see "Test ids" in CODING_STANDARDS.md.

/**
 * `data-testid` (and other `data-*` attributes) for an MUI slot-props object such as `slotProps.paper`, whose type
 * does not accept a `data-*` key written out. Spread it in: `paper: { ...testIdProps('entry-editor'), sx }`.
 */
export function testIdProps(id: string, data: Record<`data-${string}`, string> = {}): object {
  return { 'data-testid': id, ...data }
}
