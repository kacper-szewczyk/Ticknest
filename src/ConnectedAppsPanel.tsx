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
import { mcpServerUrl } from './lib/firebase'
import { listMcpConnections, revokeMcpConnection, type McpConnection } from './lib/mcp'
import { EmptyText, FormMessage, ListRow, LiveStatus, LoadingState, SectionCard, SectionHeading } from './ui'

/**
 * Settings → Connected apps: the MCP server URL to add to an AI app, and the apps connected as this user, each of
 * which can be disconnected. Shown only when the MCP feature is on.
 */
export function ConnectedAppsPanel() {
  const { t } = useTranslation()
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
        if (active) setLoadError(t('mcp.connectedApps.loadFailed'))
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
      setNotice(t('mcp.connectedApps.urlCopied'))
    } catch {
      setNotice(t('mcp.connectedApps.copyManually'))
    }
  }

  async function disconnect(connection: McpConnection) {
    setBusy(true)
    setError('')
    try {
      await revokeMcpConnection(connection.id)
      setConnections((current) => current?.filter(({ id }) => id !== connection.id) ?? null)
      setNotice(t('mcp.connectedApps.disconnected', { name: connection.clientName }))
      setPending(null)
    } catch {
      setError(t('mcp.connectedApps.disconnectFailed', { name: connection.clientName }))
      setPending(null)
    } finally {
      setBusy(false)
    }
  }

  return (
    <SectionCard labelledBy="connected-apps-heading">
      <SectionHeading
        id="connected-apps-heading"
        kicker={t('mcp.connectedApps.kicker')}
        title={t('mcp.connectedApps.title')}
      />
      <Typography variant="body2" color="text.secondary" sx={{ mt: 1, lineHeight: 1.6 }}>
        {t('mcp.connectedApps.description')}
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
          label={t('mcp.connectedApps.serverUrl')}
          value={mcpServerUrl}
          onFocus={(event) => event.target.select()}
          slotProps={{ htmlInput: { readOnly: true } }}
        />
        <Button variant="outlined" onClick={() => void copyUrl()} sx={{ flex: '0 0 auto' }}>
          {t('mcp.connectedApps.copyUrl')}
        </Button>
      </Paper>
      <LiveStatus>{notice}</LiveStatus>
      {error && <FormMessage severity="error">{error}</FormMessage>}
      {loadError && <FormMessage severity="error">{loadError}</FormMessage>}
      <Box sx={{ mt: 2 }}>
        {!connections && !loadError && <LoadingState label={t('mcp.connectedApps.loading')} sx={{ py: 3 }} />}
        {connections?.length === 0 && <EmptyText>{t('mcp.connectedApps.empty')}</EmptyText>}
        {connections?.map((connection) => (
          <ListRow key={connection.id}>
            <Box sx={{ minWidth: 0, flex: 1 }}>
              <Typography variant="body1" sx={{ fontWeight: 600, overflowWrap: 'anywhere' }}>
                {connection.clientName}
              </Typography>
              <Typography variant="body2" color="text.secondary">
                {[
                  connection.createdAt !== null &&
                    t('mcp.connectedApps.connectedOn', { date: formatDate(connection.createdAt) }),
                  connection.lastUsedAt !== null &&
                    t('mcp.connectedApps.lastUsed', { date: formatDate(connection.lastUsedAt) }),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </Typography>
            </Box>
            <Button
              color="error"
              variant="outlined"
              aria-label={t('mcp.connectedApps.disconnectLabel', { name: connection.clientName })}
              onClick={() => setPending(connection)}
            >
              {t('mcp.connectedApps.disconnect')}
            </Button>
          </ListRow>
        ))}
      </Box>
      <Dialog open={pending !== null} onClose={() => !busy && setPending(null)}>
        <DialogTitle>{t('mcp.connectedApps.disconnectTitle', { name: pending?.clientName ?? '' })}</DialogTitle>
        <DialogContent>
          <DialogContentText>{t('mcp.connectedApps.disconnectBody')}</DialogContentText>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPending(null)} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button color="error" variant="contained" disabled={busy} onClick={() => pending && void disconnect(pending)}>
            {t('mcp.connectedApps.disconnect')}
          </Button>
        </DialogActions>
      </Dialog>
    </SectionCard>
  )
}
