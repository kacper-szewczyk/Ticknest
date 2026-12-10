import { useEffect, useState } from 'react'
import type { CalendarPreferences } from './lib/calendarPreferences'
import { isGoogleCalendarAvailable } from './lib/googleCalendarConfig'

/**
 * Follows the member's calendar settings for the workspace. Returns undefined while loading and when the feature is
 * unavailable, so nothing is read from Firestore then. The settings module loads only when the feature is on, which
 * keeps it out of the Timesheet's first load.
 */
export function useCalendarPreferences(workspaceId: string, uid: string): CalendarPreferences | undefined {
  const isAvailable = isGoogleCalendarAvailable()
  const key = `${workspaceId}/${uid}`
  const [state, setState] = useState<{ key: string; preferences: CalendarPreferences } | null>(null)
  useEffect(() => {
    if (!isAvailable) return
    let active = true
    let unsubscribe: (() => void) | undefined
    import('./lib/calendarPreferences')
      .then(({ EMPTY_CALENDAR_PREFERENCES, subscribeToCalendarPreferences }) => {
        if (!active) return
        unsubscribe = subscribeToCalendarPreferences(
          workspaceId,
          uid,
          (preferences) => setState({ key: `${workspaceId}/${uid}`, preferences }),
          (error) => {
            console.error('Could not load the calendar settings.', 'code' in error ? error.code : error.name)
            setState({ key: `${workspaceId}/${uid}`, preferences: EMPTY_CALENDAR_PREFERENCES })
          },
        )
      })
      .catch((error: unknown) =>
        console.error('Could not load the calendar settings.', error instanceof Error ? error.name : error),
      )
    return () => {
      active = false
      unsubscribe?.()
    }
  }, [isAvailable, workspaceId, uid])
  if (!isAvailable) return undefined
  return state?.key === key ? state.preferences : undefined
}
