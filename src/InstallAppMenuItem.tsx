import ListItemIcon from '@mui/material/ListItemIcon'
import MenuItem from '@mui/material/MenuItem'
import { NavIcon } from './AppShell'
import { useTranslation } from './i18n'
import { promptInstall } from './lib/pwa'
import { usePwaState } from './usePwaState'

/**
 * "Install app" in the account menu. Only shown where the browser offers installation (Chromium's
 * `beforeinstallprompt`) and the app is not already running installed; iOS installs from Share › Add to Home Screen.
 */
export function InstallAppMenuItem({ onClick }: { onClick?: () => void }) {
  const { t } = useTranslation()
  const { canInstall } = usePwaState()
  if (!canInstall) return null

  return (
    <MenuItem
      onClick={() => {
        onClick?.()
        void promptInstall()
      }}
    >
      <ListItemIcon>
        <NavIcon>
          <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
        </NavIcon>
      </ListItemIcon>
      {t('shell.installApp')}
    </MenuItem>
  )
}
