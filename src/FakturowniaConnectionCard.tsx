import { type FormEvent, useEffect, useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { useTranslation } from './i18n'
import { readableError } from './lib/errors'
import {
  type FakturowniaConnection,
  connectFakturownia,
  disconnectFakturownia,
  invoicingErrorMessage,
  subscribeToFakturowniaConnection,
} from './lib/invoicing'
import { FormMessage, SectionCard, SectionHeading } from './ui'

/**
 * The owner connects a Fakturownia account (the invoicing feature). The token goes straight to a callable, which checks
 * it with Fakturownia and stores it where no web client can read it; this card only ever shows its last characters.
 */
export function FakturowniaConnectionCard({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation()
  const [connection, setConnection] = useState<FakturowniaConnection | null | undefined>(undefined)
  const [subdomain, setSubdomain] = useState('')
  const [apiToken, setApiToken] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(
    () =>
      subscribeToFakturowniaConnection(workspaceId, setConnection, (loadError) => setError(readableError(loadError))),
    [workspaceId],
  )

  async function connect(event: FormEvent) {
    event.preventDefault()
    setError('')
    setNotice('')
    if (!subdomain.trim() || !apiToken.trim()) {
      setError(t('invoices.connection.required'))
      return
    }
    setPending(true)
    try {
      await connectFakturownia(workspaceId, subdomain, apiToken.trim())
      setApiToken('')
      setNotice(t('invoices.connection.connected'))
    } catch (connectError) {
      setError(invoicingErrorMessage(connectError))
    } finally {
      setPending(false)
    }
  }

  async function disconnect() {
    if (!window.confirm(t('invoices.connection.confirmDisconnect'))) return
    setError('')
    setNotice('')
    setPending(true)
    try {
      await disconnectFakturownia(workspaceId)
      setNotice(t('invoices.connection.disconnected'))
    } catch (disconnectError) {
      setError(invoicingErrorMessage(disconnectError))
    } finally {
      setPending(false)
    }
  }

  return (
    <SectionCard labelledBy="fakturownia-heading">
      <SectionHeading
        id="fakturownia-heading"
        kicker={t('invoices.connection.kicker')}
        title={t('invoices.connection.title')}
        description={t('invoices.connection.description')}
      />
      {error && <FormMessage severity="error">{error}</FormMessage>}
      {notice && <FormMessage severity="success">{notice}</FormMessage>}
      {connection === undefined ? null : connection ? (
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          spacing={1.5}
          sx={{ mt: 2.5, alignItems: { sm: 'center' }, justifyContent: 'space-between' }}
        >
          <Typography variant="body2">
            {t('invoices.connection.status', {
              account: `${connection.subdomain}.fakturownia.pl`,
              last4: connection.tokenLast4,
            })}
          </Typography>
          <Button variant="outlined" color="error" onClick={() => void disconnect()} disabled={pending}>
            {t('invoices.connection.disconnect')}
          </Button>
        </Stack>
      ) : (
        <Box component="form" onSubmit={(event) => void connect(event)} noValidate sx={{ mt: 2.5 }}>
          <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)' } }}>
            <TextField
              label={t('invoices.connection.subdomain')}
              helperText={t('invoices.connection.subdomainHelp')}
              value={subdomain}
              onChange={(event) => setSubdomain(event.target.value)}
              autoComplete="off"
              slotProps={{ htmlInput: { maxLength: 200, spellCheck: false } }}
            />
            <TextField
              label={t('invoices.connection.apiToken')}
              helperText={t('invoices.connection.apiTokenHelp')}
              type="password"
              value={apiToken}
              onChange={(event) => setApiToken(event.target.value)}
              autoComplete="off"
              slotProps={{ htmlInput: { maxLength: 200 } }}
            />
          </Box>
          <Button type="submit" variant="contained" disabled={pending} sx={{ mt: 2 }}>
            {t('invoices.connection.connect')}
          </Button>
        </Box>
      )}
    </SectionCard>
  )
}
