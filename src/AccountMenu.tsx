import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'
import ListItemIcon from '@mui/material/ListItemIcon'
import Menu from '@mui/material/Menu'
import MenuItem from '@mui/material/MenuItem'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import { alpha, type Theme } from '@mui/material/styles'
import type { User } from 'firebase/auth'
import { type MouseEvent, useId, useState } from 'react'
import { NavIcon } from './AppShell'
import { useTranslation } from './i18n'
import { InstallAppMenuItem } from './InstallAppMenuItem'
import { signOutUser } from './lib/auth'
import { initialOf } from './lib/initials'

const hoverSx = { '&:hover': { bgcolor: (theme: Theme) => alpha(theme.palette.app.sidebar.strong, 0.09) } }

function Avatar({ name }: { name: string | null }) {
  return (
    <Box
      aria-hidden="true"
      sx={{
        display: 'grid',
        placeItems: 'center',
        width: 36,
        height: 36,
        flexShrink: 0,
        borderRadius: '50%',
        bgcolor: 'app.sidebar.avatarBg',
        color: 'app.sidebar.avatarText',
        fontSize: 13,
        fontWeight: 700,
      }}
    >
      {initialOf(name)}
    </Box>
  )
}

/**
 * The profile block at the bottom of the sidebar: avatar, name and email as a button that opens a menu with the
 * account actions ("Install app" where the browser offers it, and "Sign out"). In the collapsed rail only the avatar
 * shows, and the menu opens to its right.
 */
export function AccountMenu({ user, compact = false }: { user: User; compact?: boolean }) {
  const { t } = useTranslation()
  const [anchor, setAnchor] = useState<HTMLElement | null>(null)
  const menuId = useId()
  const account = user.email ?? user.displayName ?? t('shell.yourAccount')
  const open = !!anchor
  const close = () => setAnchor(null)

  const triggerProps = {
    'aria-haspopup': 'menu' as const,
    'aria-expanded': open,
    'aria-controls': open ? menuId : undefined,
    'data-testid': 'account-menu',
    onClick: (event: MouseEvent<HTMLElement>) => setAnchor(event.currentTarget),
  }

  const trigger = compact ? (
    <Tooltip title={account} placement="right">
      {/* Only the avatar shows here, so the button needs a label; the full button is named by its visible text. */}
      <ButtonBase
        {...triggerProps}
        aria-label={t('shell.accountMenu', { account })}
        sx={{ borderRadius: '50%', p: 0.5, ...hoverSx }}
      >
        <Avatar name={user.displayName || user.email} />
      </ButtonBase>
    </Tooltip>
  ) : (
    <ButtonBase
      {...triggerProps}
      sx={{ gap: 1.25, justifyContent: 'flex-start', px: 1, py: 0.5, minWidth: 0, borderRadius: 1, ...hoverSx }}
    >
      <Avatar name={user.displayName || user.email} />
      <Box sx={{ minWidth: 0, flex: 1, textAlign: 'left' }}>
        <Typography variant="body2" noWrap sx={{ color: 'app.sidebar.strong', fontWeight: 600 }}>
          {user.displayName || t('shell.yourAccount')}
        </Typography>
        <Typography variant="caption" noWrap sx={{ display: 'block', color: 'app.sidebar.muted' }}>
          {user.email}
        </Typography>
      </Box>
      <Box component="span" sx={{ display: 'flex', color: 'app.sidebar.muted' }}>
        <NavIcon>
          <path d="M8 9l4-4 4 4M8 15l4 4 4-4" />
        </NavIcon>
      </Box>
    </ButtonBase>
  )

  return (
    <>
      {trigger}
      <Menu
        anchorEl={anchor}
        open={open}
        onClose={close}
        anchorOrigin={compact ? { vertical: 'bottom', horizontal: 'right' } : { vertical: 'top', horizontal: 'left' }}
        transformOrigin={{ vertical: 'bottom', horizontal: 'left' }}
        slotProps={{
          paper: { sx: compact ? { ml: 1 } : { mt: -1, minWidth: anchor?.offsetWidth } },
          list: { id: menuId },
        }}
      >
        <InstallAppMenuItem onClick={close} />
        <MenuItem
          data-testid="sign-out"
          onClick={() => {
            close()
            void signOutUser()
          }}
        >
          <ListItemIcon>
            <NavIcon>
              <path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3M10 17l5-5-5-5M15 12H4" />
            </NavIcon>
          </ListItemIcon>
          {t('shell.signOut')}
        </MenuItem>
      </Menu>
    </>
  )
}
