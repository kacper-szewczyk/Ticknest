import { type FormEvent, useEffect, useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Stack from '@mui/material/Stack'
import TextField from '@mui/material/TextField'
import Typography from '@mui/material/Typography'
import { useTranslation } from './i18n'
import { readableError } from './lib/errors'
import {
  type InvoicingConnection,
  type InvoicingConnector,
  connectInvoicing,
  disconnectInvoicing,
  invoicingErrorMessage,
  listInvoicingConnectors,
  subscribeToInvoicingConnection,
} from './lib/invoicing'
import { EmptyState, FormMessage, ListRow, SectionCard, SectionHeading } from './ui'

/**
 * The owner connects an invoicing tool (the invoicing feature). Every connector the Functions offer is listed, with
 * one field per credential it needs; only one can be connected at a time. Credentials go straight to a callable, which
 * checks them with the tool and stores them where no web client can read them; this card only ever shows the last
 * characters of the secret.
 */
export function InvoicingConnectionsCard({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation()
  const [connectors, setConnectors] = useState<InvoicingConnector[] | null>(null)
  const [connection, setConnection] = useState<InvoicingConnection | null | undefined>(undefined)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    listInvoicingConnectors(workspaceId).then(
      (list) => active && setConnectors(list),
      (loadError: unknown) => active && setError(invoicingErrorMessage(loadError)),
    )
    return () => {
      active = false
    }
  }, [workspaceId])
  useEffect(
    () => subscribeToInvoicingConnection(workspaceId, setConnection, (loadError) => setError(readableError(loadError))),
    [workspaceId],
  )

  const connected = connection ? connectors?.find((connector) => connector.id === connection.connectorId) : undefined
  return (
    <SectionCard labelledBy="invoicing-connections-heading">
      <SectionHeading
        id="invoicing-connections-heading"
        kicker={t('invoices.connection.kicker')}
        title={t('invoices.connection.title')}
        description={t('invoices.connection.description')}
      />
      {error && <FormMessage severity="error">{error}</FormMessage>}
      {connection && (
        <Typography variant="body2" sx={{ mt: 2 }}>
          {connected
            ? t('invoices.connection.oneAtATime', { connector: connected.name })
            : t('invoices.connection.unknownConnected')}
        </Typography>
      )}
      {connectors !== null && connection !== undefined && (
        <Box sx={{ mt: 1.5 }}>
          {connectors.length === 0 && <EmptyState icon="plug" title={t('invoices.connection.none')} sx={{ mt: 0 }} />}
          {connectors.map((connector) => (
            <ConnectorRow
              key={connector.id}
              workspaceId={workspaceId}
              connector={connector}
              connection={connection?.connectorId === connector.id ? connection : null}
              blockedBy={connection && connection.connectorId !== connector.id ? (connected?.name ?? '') : null}
            />
          ))}
        </Box>
      )}
    </SectionCard>
  )
}

function ConnectorRow({
  workspaceId,
  connector,
  connection,
  blockedBy,
}: {
  workspaceId: string
  connector: InvoicingConnector
  connection: InvoicingConnection | null
  /** The name of the other connected tool, which has to be disconnected first. */
  blockedBy: string | null
}) {
  const { t } = useTranslation()
  const [values, setValues] = useState<Record<string, string>>({})
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const headingId = `invoicing-connector-${connector.id}`
  const text = (key: string, fallback = '') =>
    t(`invoices.connectors.${connector.id}.${key}`, { defaultValue: fallback, connector: connector.name })

  async function connect(event: FormEvent) {
    event.preventDefault()
    setError('')
    setNotice('')
    const credentials = Object.fromEntries(
      connector.credentialFields.map((field) => [field.id, (values[field.id] ?? '').trim()]),
    )
    if (Object.values(credentials).some((value) => !value)) {
      setError(t('invoices.connection.required'))
      return
    }
    setPending(true)
    try {
      await connectInvoicing(workspaceId, connector.id, credentials)
      setValues({})
      setNotice(t('invoices.connection.connected', { connector: connector.name }))
    } catch (connectError) {
      setError(invoicingErrorMessage(connectError))
    } finally {
      setPending(false)
    }
  }

  async function disconnect() {
    if (!window.confirm(t('invoices.connection.confirmDisconnect', { connector: connector.name }))) return
    setError('')
    setNotice('')
    setPending(true)
    try {
      await disconnectInvoicing(workspaceId, connector.id)
      setNotice(t('invoices.connection.disconnected', { connector: connector.name }))
    } catch (disconnectError) {
      setError(invoicingErrorMessage(disconnectError))
    } finally {
      setPending(false)
    }
  }

  return (
    <ListRow sx={{ flexDirection: 'column', alignItems: 'stretch' }}>
      <Box component="section" aria-labelledby={headingId}>
        <Typography id={headingId} variant="subtitle1" component="h3" sx={{ fontWeight: 600 }}>
          {connector.name}
        </Typography>
        <Typography variant="body2" color="text.secondary">
          {text('description')}
        </Typography>
        {error && <FormMessage severity="error">{error}</FormMessage>}
        {notice && <FormMessage severity="success">{notice}</FormMessage>}
        {connection ? (
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            spacing={1.5}
            sx={{ mt: 1.5, alignItems: { sm: 'center' }, justifyContent: 'space-between' }}
          >
            <Typography variant="body2">
              {t('invoices.connection.status', { account: connection.accountLabel, last4: connection.last4 })}
            </Typography>
            <Button variant="outlined" color="error" onClick={() => void disconnect()} disabled={pending}>
              {t('invoices.connection.disconnect')}
            </Button>
          </Stack>
        ) : blockedBy !== null ? (
          <Typography variant="body2" color="text.secondary" sx={{ mt: 1 }}>
            {t('invoices.connection.disconnectFirst', {
              connector: blockedBy || t('invoices.errors.anyConnector'),
            })}
          </Typography>
        ) : (
          <Box component="form" onSubmit={(event) => void connect(event)} noValidate sx={{ mt: 1.5 }}>
            <Box sx={{ display: 'grid', gap: 1.5, gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)' } }}>
              {connector.credentialFields.map((field) => (
                <TextField
                  key={field.id}
                  label={text(`fields.${field.id}`, field.id)}
                  helperText={text(`fieldHelp.${field.id}`)}
                  type={field.secret ? 'password' : 'text'}
                  value={values[field.id] ?? ''}
                  onChange={(event) => setValues((current) => ({ ...current, [field.id]: event.target.value }))}
                  autoComplete="off"
                  slotProps={{ htmlInput: { maxLength: field.maxLength, spellCheck: false } }}
                />
              ))}
            </Box>
            <Button type="submit" variant="contained" disabled={pending} sx={{ mt: 2 }}>
              {t('invoices.connection.connect')}
            </Button>
          </Box>
        )}
      </Box>
    </ListRow>
  )
}
