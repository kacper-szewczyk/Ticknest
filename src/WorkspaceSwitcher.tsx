import Box from '@mui/material/Box'
import ButtonBase from '@mui/material/ButtonBase'
import Tooltip from '@mui/material/Tooltip'
import Typography from '@mui/material/Typography'
import { type Theme, alpha } from '@mui/material/styles'
import type { ChangeEvent } from 'react'
import { useTranslation } from './i18n'
import { initialOf } from './lib/initials'
import { useSidebarControls } from './sidebarControls'

type WorkspaceOption = { id: string; name: string }

const eyebrowSx = {
  fontSize: 11,
  fontWeight: 700,
  letterSpacing: '.12em',
  textTransform: 'uppercase',
  color: 'app.sidebar.muted',
} as const

/**
 * The sidebar's workspace heading. With several workspaces it is a select that switches between them;
 * with only one there is nothing to choose, so it shows that workspace's name as a title.
 */
export function WorkspaceSwitcher({
  workspaces,
  activeId,
  onChange,
}: {
  workspaces: WorkspaceOption[]
  activeId: string | null
  onChange: (workspaceId: string) => void
}) {
  const { t } = useTranslation()
  if (workspaces.length === 0) return null

  if (workspaces.length === 1) {
    const [only] = workspaces
    return (
      <Box sx={{ display: 'grid', gap: 0.5, px: 1 }}>
        <Typography component="span" sx={eyebrowSx}>
          {t('shell.workspace')}
        </Typography>
        <Typography
          component="p"
          title={only.name}
          sx={{
            m: 0,
            color: 'app.sidebar.strong',
            fontSize: 16,
            fontWeight: 700,
            lineHeight: 1.3,
            overflowWrap: 'anywhere',
            display: '-webkit-box',
            WebkitLineClamp: 2,
            WebkitBoxOrient: 'vertical',
            overflow: 'hidden',
          }}
        >
          {only.name}
        </Typography>
      </Box>
    )
  }

  return (
    <Box component="label" sx={{ display: 'grid', gap: 0.5, px: 1 }}>
      <Typography component="span" sx={eyebrowSx}>
        {t('shell.workspace')}
      </Typography>
      <Box
        component="select"
        value={activeId ?? ''}
        onChange={(event: ChangeEvent<HTMLSelectElement>) => onChange(event.target.value)}
        sx={{
          width: '100%',
          minHeight: 40,
          px: 1.25,
          borderRadius: '9px',
          border: '1px solid',
          borderColor: (theme) => alpha(theme.palette.app.sidebar.strong, 0.16),
          bgcolor: (theme) => alpha(theme.palette.app.sidebar.strong, 0.06),
          color: 'app.sidebar.strong',
          font: 'inherit',
          fontSize: 14,
          fontWeight: 600,
          '&:focus-visible': {
            outline: (theme) => `3px solid ${theme.palette.app.sidebar.accent}`,
            outlineOffset: 1,
          },
          '& option': { color: 'text.primary', bgcolor: 'background.paper' },
        }}
      >
        {workspaces.map((workspace) => (
          <option key={workspace.id} value={workspace.id}>
            {workspace.name}
          </option>
        ))}
      </Box>
    </Box>
  )
}

const badgeSx = {
  display: 'grid',
  placeItems: 'center',
  width: 40,
  height: 40,
  borderRadius: '10px',
  border: '1px solid',
  borderColor: (theme: Theme) => alpha(theme.palette.app.sidebar.strong, 0.16),
  bgcolor: (theme: Theme) => alpha(theme.palette.app.sidebar.strong, 0.06),
  color: 'app.sidebar.strong',
  fontSize: 15,
  fontWeight: 700,
} as const

/**
 * Collapsed-rail stand-in for the workspace heading. With several workspaces it expands the sidebar
 * to reveal the select; with only one it is a plain badge naming the workspace.
 */
export function CompactWorkspaceSwitcher({ name, canSwitch }: { name: string | undefined; canSwitch: boolean }) {
  const { expand } = useSidebarControls()
  const { t } = useTranslation()

  if (!canSwitch) {
    const label = t('workspace.currentCompact', { name: name ?? '' })
    return (
      <Tooltip title={label} placement="right">
        <Box role="img" aria-label={label} sx={badgeSx}>
          {initialOf(name)}
        </Box>
      </Tooltip>
    )
  }

  const label = name ? t('workspace.switchCompact', { name }) : t('workspace.switchCompactNone')
  return (
    <Tooltip title={label} placement="right">
      <ButtonBase
        aria-label={label}
        onClick={expand}
        sx={{ ...badgeSx, '&:hover': { bgcolor: (theme) => alpha(theme.palette.app.sidebar.strong, 0.12) } }}
      >
        {initialOf(name)}
      </ButtonBase>
    </Tooltip>
  )
}
