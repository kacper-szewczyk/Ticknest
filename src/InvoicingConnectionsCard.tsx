import { type FormEvent, useEffect, useRef, useState } from 'react'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import ButtonBase from '@mui/material/ButtonBase'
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
import { EmptyState, FormMessage, SectionCard, SectionHeading } from './ui'

/**
 * The owner connects an invoicing tool (the invoicing feature) in steps: choose one of the connectors the Functions
 * offer, then type the credentials it needs. Only one tool can be connected at a time, so once one is, the card shows
 * only that tool and a way to disconnect it. Credentials go straight to a callable, which checks them with the tool and
 * stores them where no web client can read them; this card only ever shows the last characters of the secret.
 */
export function InvoicingConnectionsCard({ workspaceId }: { workspaceId: string }) {
  const { t } = useTranslation()
  const [connectors, setConnectors] = useState<InvoicingConnector[] | null>(null)
  const [connection, setConnection] = useState<InvoicingConnection | null | undefined>(undefined)
  const [chosenId, setChosenId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const choiceRefs = useRef(new Map<string, HTMLButtonElement>())
  /** The element to focus after the next render, when the owner moves between steps. */
  const focusNext = useRef<(() => HTMLElement | null | undefined) | null>(null)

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
  useEffect(() => {
    const target = focusNext.current?.()
    if (target) {
      focusNext.current = null
      target.focus()
    }
  })

  const connected = connection ? connectors?.find((connector) => connector.id === connection.connectorId) : undefined
  const chosen = connection ? undefined : connectors?.find((connector) => connector.id === chosenId)
  const stepHeading = () => document.getElementById(STEP_HEADING_ID)

  function choose(connectorId: string) {
    setNotice('')
    setChosenId(connectorId)
    focusNext.current = stepHeading
  }
  function back() {
    const previous = chosenId
    setChosenId(null)
    focusNext.current = () => (previous ? choiceRefs.current.get(previous) : null)
  }
  function onConnected(connector: InvoicingConnector) {
    setNotice(t('invoices.connection.connected', { connector: connector.name }))
    focusNext.current = () => document.getElementById(CONNECTED_HEADING_ID)
  }
  function onDisconnected(connector: InvoicingConnector) {
    setChosenId(null)
    setNotice(t('invoices.connection.disconnected', { connector: connector.name }))
    focusNext.current = () => document.getElementById(CHOOSE_HEADING_ID)
  }

  return (
    <SectionCard labelledBy="invoicing-connections-heading">
      <SectionHeading
        id="invoicing-connections-heading"
        kicker={t('invoices.connection.kicker')}
        title={t('invoices.connection.title')}
        description={t('invoices.connection.description')}
      />
      {error && <FormMessage severity="error">{error}</FormMessage>}
      {notice && <FormMessage severity="success">{notice}</FormMessage>}
      {connectors !== null && connection !== undefined && (
        <Box sx={{ mt: 2 }}>
          {connection ? (
            connected ? (
              <ConnectedService
                workspaceId={workspaceId}
                connector={connected}
                connection={connection}
                onDisconnected={onDisconnected}
              />
            ) : (
              <Typography variant="body2">{t('invoices.connection.unknownConnected')}</Typography>
            )
          ) : chosen ? (
            <CredentialsStep workspaceId={workspaceId} connector={chosen} onBack={back} onConnected={onConnected} />
          ) : connectors.length === 0 ? (
            <EmptyState icon="plug" title={t('invoices.connection.none')} sx={{ mt: 0 }} />
          ) : (
            <Box component="section" aria-labelledby={CHOOSE_HEADING_ID}>
              <Typography
                id={CHOOSE_HEADING_ID}
                variant="subtitle1"
                component="h3"
                tabIndex={-1}
                sx={{ fontWeight: 600, outline: 'none' }}
              >
                {t('invoices.connection.chooseTitle')}
              </Typography>
              <Box component="ul" sx={{ listStyle: 'none', p: 0, m: 0, mt: 1 }}>
                {connectors.map((connector) => (
                  <Box component="li" key={connector.id} sx={{ borderBottom: 1, borderColor: 'divider' }}>
                    <ButtonBase
                      ref={(element: HTMLButtonElement | null) => {
                        if (element) choiceRefs.current.set(connector.id, element)
                        else choiceRefs.current.delete(connector.id)
                      }}
                      onClick={() => choose(connector.id)}
                      sx={{
                        width: '100%',
                        justifyContent: 'space-between',
                        gap: 1.5,
                        py: 1.5,
                        px: 1,
                        textAlign: 'left',
                        borderRadius: 1,
                        '&:hover': { bgcolor: 'action.hover' },
                        '&.Mui-focusVisible': { outline: 2, outlineColor: 'primary.main', outlineOffset: -2 },
                      }}
                    >
                      <Box sx={{ minWidth: 0 }}>
                        <Typography component="span" variant="body1" sx={{ display: 'block', fontWeight: 600 }}>
                          {connector.name}
                        </Typography>
                        <Typography component="span" variant="body2" color="text.secondary" sx={{ display: 'block' }}>
                          {t(`invoices.connectors.${connector.id}.summary`, { defaultValue: '' })}
                        </Typography>
                      </Box>
                      <Box
                        component="svg"
                        aria-hidden
                        viewBox="0 0 24 24"
                        sx={{
                          width: 20,
                          height: 20,
                          flexShrink: 0,
                          fill: 'none',
                          stroke: 'currentColor',
                          strokeWidth: 2,
                          color: 'text.secondary',
                        }}
                      >
                        <path d="m9 6 6 6-6 6" strokeLinecap="round" strokeLinejoin="round" />
                      </Box>
                    </ButtonBase>
                  </Box>
                ))}
              </Box>
            </Box>
          )}
        </Box>
      )}
    </SectionCard>
  )
}

const STEP_HEADING_ID = 'invoicing-connector-heading'
const CHOOSE_HEADING_ID = 'invoicing-choose-heading'
const CONNECTED_HEADING_ID = 'invoicing-connected-heading'

function useConnectorText(connector: InvoicingConnector) {
  const { t } = useTranslation()
  return (key: string, fallback = '') =>
    t(`invoices.connectors.${connector.id}.${key}`, { defaultValue: fallback, connector: connector.name })
}

function StepHeading({ id, children }: { id: string; children: string }) {
  return (
    <Typography id={id} variant="subtitle1" component="h3" tabIndex={-1} sx={{ fontWeight: 600, outline: 'none' }}>
      {children}
    </Typography>
  )
}

function CredentialsStep({
  workspaceId,
  connector,
  onBack,
  onConnected,
}: {
  workspaceId: string
  connector: InvoicingConnector
  onBack: () => void
  onConnected: (connector: InvoicingConnector) => void
}) {
  const { t } = useTranslation()
  const text = useConnectorText(connector)
  const [values, setValues] = useState<Record<string, string>>({})
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function connect(event: FormEvent) {
    event.preventDefault()
    setError('')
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
      onConnected(connector)
    } catch (connectError) {
      setError(invoicingErrorMessage(connectError))
      setPending(false)
    }
  }

  return (
    <Box component="section" aria-labelledby={STEP_HEADING_ID}>
      <StepHeading id={STEP_HEADING_ID}>
        {t('invoices.connection.connectTitle', { connector: connector.name })}
      </StepHeading>
      <Typography variant="body2" color="text.secondary">
        {text('description')}
      </Typography>
      {error && <FormMessage severity="error">{error}</FormMessage>}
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
        <Stack direction="row" spacing={1.5} sx={{ mt: 2 }}>
          <Button type="submit" variant="contained" disabled={pending}>
            {t('invoices.connection.connect')}
          </Button>
          <Button variant="text" onClick={onBack} disabled={pending}>
            {t('invoices.connection.back')}
          </Button>
        </Stack>
      </Box>
    </Box>
  )
}

function ConnectedService({
  workspaceId,
  connector,
  connection,
  onDisconnected,
}: {
  workspaceId: string
  connector: InvoicingConnector
  connection: InvoicingConnection
  onDisconnected: (connector: InvoicingConnector) => void
}) {
  const { t } = useTranslation()
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')

  async function disconnect() {
    if (!window.confirm(t('invoices.connection.confirmDisconnect', { connector: connector.name }))) return
    setError('')
    setPending(true)
    try {
      await disconnectInvoicing(workspaceId, connector.id)
      onDisconnected(connector)
    } catch (disconnectError) {
      setError(invoicingErrorMessage(disconnectError))
      setPending(false)
    }
  }

  return (
    <Box component="section" aria-labelledby={CONNECTED_HEADING_ID}>
      <StepHeading id={CONNECTED_HEADING_ID}>{connector.name}</StepHeading>
      <Typography variant="body2" color="text.secondary">
        {t('invoices.connection.oneAtATime', { connector: connector.name })}
      </Typography>
      {error && <FormMessage severity="error">{error}</FormMessage>}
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
    </Box>
  )
}
