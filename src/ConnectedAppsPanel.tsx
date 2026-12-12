import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Dialog from '@mui/material/Dialog'
import DialogActions from '@mui/material/DialogActions'
import DialogContent from '@mui/material/DialogContent'
import DialogContentText from '@mui/material/DialogContentText'
import DialogTitle from '@mui/material/DialogTitle'
import Paper from '@mui/material/Paper'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { useEffect, useState } from 'react'
import { useAppLanguage, useTranslation } from './i18n'
import { MCP_NAMESPACE } from './i18n/mcpNamespace'
import { listMcpConnections, mcpServerUrl, revokeMcpConnection, type McpConnection } from './lib/mcp'
import { EmptyState, FormMessage, ListRow, LiveStatus, LoadingState, SectionCard, SectionHeading } from './ui'

/**
 * Settings → Connected apps: the MCP server URL to add to an AI app, and the apps connected as this user, each of
 * which can be disconnected. Shown only when the MCP feature is on.
 */
export function ConnectedAppsPanel() {
  const { t } = useTranslation(MCP_NAMESPACE)
  const { t: tCommon } = useTranslation()
  const language = useAppLanguage()
  const [connections, setConnections] = useState<McpConnection[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState<McpConnection | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    listMcpConnections()
      .then((loaded) => {
        if (active) setConnections(loaded)
      })
      .catch(() => {
        if (active) setLoadError(t('connectedApps.loadFailed'))
      })
    return () => {
      active = false
    }
  }, [t])

  const formatDate = (millis: number) =>
    new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(new Date(millis))

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(mcpServerUrl)
      setNotice(t('connectedApps.urlCopied'))
    } catch {
      setNotice(t('connectedApps.copyManually'))
    }
  }

  async function disconnect(connection: McpConnection) {
    setBusy(true)
    setError('')
    try {
      await revokeMcpConnection(connection.id)
      setConnections((current) => current?.filter(({ id }) => id !== connection.id) ?? null)
      setNotice(t('connectedApps.disconnected', { name: connection.clientName }))
      setPending(null)
    } catch {
      setError(t('connectedApps.disconnectFailed', { name: connection.clientName }))
      setPending(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SectionCard labelledBy="connected-apps-heading">
      <SectionHeading id="connected-apps-heading" kicker={t('connectedApps.kicker')} title={t('connectedApps.title')} />
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1, lineHeight: 1.6 }}>
        {t('connectedApps.description')}
      </Typography>
      <Paper
        variant="outlined"
        sx={{
          display: 'flex',
          flexDirection: { xs: 'column', sm: 'row' },
          alignItems: { sm: 'center' },
          gap: 1.25,
          mt: 1.75,
          p: 1.5,
          bgcolor: 'app.tint',
        }}
      >
        <TextField
          label={t('connectedApps.serverUrl')}
          value={mcpServerUrl}
          onFocus={(event) => event.target.select()}
          slotProps={{ htmlInput: { readOnly: true } }}
        />
        <Button variant="outlined" onClick={() => void copyUrl()} sx={{ flex: '0 0 auto' }}>
          {t('connectedApps.copyUrl')}
        </Button>
      </Paper>
      <LiveStatus>{notice}</LiveStatus>
      {error && <FormMessage severity="error">{error}</FormMessage>}
      {loadError && <FormMessage severity="error">{loadError}</FormMessage>}
      <Box sx={{ mt: 2 }}>
        {!connections && !loadError && <LoadingState label={t('connectedApps.loading')} sx={{ py: 3 }} />}
        {connections?.length === 0 && (
          <EmptyState
            icon="link"
            testId="connected-apps-empty"
            title={t('connectedApps.empty')}
            description={t('connectedApps.emptyHint')}
            sx={{ mt: 0 }}
          />
        )}
        {connections?.map((connection) => (
          <ListRow key={connection.id}>
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography variant="body1" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                {connection.clientName}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {[
                  connection.createdAt !== null &&
                    t('connectedApps.connectedOn', { date: formatDate(connection.createdAt) }),
                  connection.lastUsedAt !== null &&
                    t('connectedApps.lastUsed', { date: formatDate(connection.lastUsedAt) }),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Typography>
            </Box>
            <Button
              color="error"
              variant="outlined"
              aria-label={t('connectedApps.disconnectLabel', { name: connection.clientName })}
              onClick={() => setPending(connection)}
            >
              {t('connectedApps.disconnect')}
            </Button>
          </ListRow>
        ))}
      </Box>
      <Dialog open={pending !== null} onClose={() => !busy && setPending(null)}>
        <DialogTitle>{t('connectedApps.disconnectTitle', { name: pending?.clientName ?? '' })}</DialogTitle>
        <DialogContent>
          <DialogContentText>{t('connectedApps.disconnectBody')}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPending(null)} disabled={busy}>
            {tCommon('common.cancel')}
          </Button>
          <Button color="error" variant="contained" disabled={busy} onClick={() => pending && void disconnect(pending)}>
            {t('connectedApps.disconnect')}
          </Button>
        </DialogActions>
      </Dialog>
    </SectionCard>
  )
}
