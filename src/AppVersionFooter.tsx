import Typography from '@mui/material/Typography'
import { useTranslation } from './i18n'

/** Quiet "Tickness v<version>" line at the end of the page, on signed-in and signed-out screens. */
export function AppVersionFooter() {
  const { t } = useTranslation()
  return (
    <Typography
      component="footer"
      variant="caption"
      sx={{ display: 'block', px: 2, py: 1.5, color: 'text.secondary', textAlign: 'center' }}
    >
      {t('app.version', { version: __APP_VERSION__ })}
    </Typography>
  )
}
