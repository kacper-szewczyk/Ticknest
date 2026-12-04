import Alert from '@mui/material/Alert'
import Box from '@mui/material/Box'
import Button from '@mui/material/Button'
import Link from '@mui/material/Link'
import Stack from '@mui/material/Stack'
import Typography from '@mui/material/Typography'
import { type User, signOut } from 'firebase/auth'
import { useEffect, useState } from 'react'
import { useTranslation } from './i18n'
import { MCP_NAMESPACE } from './i18n/mcpNamespace'
// Not lib/auth: it would pull invite-link helpers into a chunk shared with the initial load.
import { auth } from './lib/firebase'
import {
  approveMcpAuthorization,
  denyMcpAuthorization,
  getMcpAuthorizationRequest,
  type McpAuthorizationRequest,
} from './lib/mcp'
import { isMcpAuthRequestId, withoutMcpAuthRequest } from './lib/mcpLink'
import { Brand } from './Brand'
import { FormMessage, LoadingState, SectionCard } from './ui'

type ConsentState =
  | { kind: 'loading' }
  | { kind: 'ready'; request: McpAuthorizationRequest; busy: boolean; error: string }
  | { kind: 'redirecting'; host: string }
  | { kind: 'expired' }
  | { kind: 'failed' }

function isNotFound(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'functions/not-found'
}

/** Leaves the consent page for the AI app, or for Tickness itself without the request in the URL. */
function leaveTo(url: string): void {
  window.location.assign(url)
}

/**
 * Shown instead of the workspace when an AI app sends the signed-in user here to approve a connection to the MCP
 * server. Allowing it sends the browser back to the app with a single-use code; the app then acts as this user.
 */
export function McpConsentScreen({ user, requestId }: { user: User; requestId: string }) {
  const { t } = useTranslation(MCP_NAMESPACE)
  const [state, setState] = useState<ConsentState>(() =>
    isMcpAuthRequestId(requestId) ? { kind: 'loading' } : { kind: 'expired' },
  )

  useEffect(() => {
    if (!isMcpAuthRequestId(requestId)) return
    let active = true
    getMcpAuthorizationRequest(requestId)
      .then((request) => {
        if (active) setState({ kind: 'ready', request, busy: false, error: '' })
      })
      .catch((error: unknown) => {
        if (active) setState({ kind: isNotFound(error) ? 'expired' : 'failed' })
      })
    return () => {
      active = false
    }
  }, [requestId])

  async function decide(allow: boolean) {
    if (state.kind !== 'ready') return
    const { request } = state
    setState({ ...state, busy: true, error: '' })
    try {
      const redirectUrl = allow ? await approveMcpAuthorization(requestId) : await denyMcpAuthorization(requestId)
      setState({ kind: 'redirecting', host: request.redirectHost })
      leaveTo(redirectUrl)
    } catch (error) {
      if (isNotFound(error)) setState({ kind: 'expired' })
      else setState({ kind: 'ready', request, busy: false, error: t('consent.failed') })
    }
  }

  const continueToApp = (
    <Button variant="outlined" onClick={() => leaveTo(withoutMcpAuthRequest(window.location.href))}>
      {t('consent.continue')}
    </Button>
  )

  return (
    <Box component="main" sx={{ minHeight: '100vh', px: 2, py: { xs: 3, sm: 6 } }}>
      <Box sx={{ maxWidth: 560, mx: 'auto', mb: 2 }}>
        <Brand />
      </Box>
      <SectionCard labelledBy="mcp-consent-kicker" sx={{ maxWidth: 560 }}>
        <Typography variant="overline" component="p" id="mcp-consent-kicker">
          {t('consent.kicker')}
        </Typography>
        {state.kind === 'loading' && <LoadingState label={t('consent.loading')} sx={{ py: 4 }} />}
        {(state.kind === 'expired' || state.kind === 'failed') && (
          <>
            <Typography variant="h2" component="h1" sx={{ mb: 1.5 }}>
              {t('consent.problemTitle')}
            </Typography>
            <FormMessage severity="error">
              {state.kind === 'expired' ? t('consent.expired') : t('consent.failed')}
            </FormMessage>
            {continueToApp}
          </>
        )}
        {state.kind === 'redirecting' && (
          <LoadingState label={t('consent.redirecting', { host: state.host })} sx={{ py: 4 }} />
        )}
        {state.kind === 'ready' && (
          <>
            <Typography variant="h2" component="h1" sx={{ my: 1, overflowWrap: 'anywhere' }}>
              {t('consent.title', { name: state.request.clientName })}
            </Typography>
            <Typography variant="body2" sx={{ lineHeight: 1.6 }}>
              {t('consent.body', { name: state.request.clientName })}
            </Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5, overflowWrap: 'anywhere' }}>
              {t('consent.redirect', { host: state.request.redirectHost })}
            </Typography>
            {/* Static advice, not a live alert: it should not be announced on its own when the page opens. */}
            <Alert severity="warning" role="note" sx={{ mt: 2 }}>
              {t('consent.warning')}
            </Alert>
            {state.error && <FormMessage severity="error">{state.error}</FormMessage>}
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.25} sx={{ mt: 2.5 }}>
              <Button variant="contained" disabled={state.busy} onClick={() => void decide(true)}>
                {t('consent.allow')}
              </Button>
              <Button variant="outlined" disabled={state.busy} onClick={() => void decide(false)}>
                {t('consent.deny')}
              </Button>
            </Stack>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 2.5 }}>
              {t('consent.signedInAs', { email: user.email ?? '' })}{' '}
              <Link component="button" type="button" onClick={() => void signOut(auth)}>
                {t('consent.signOut')}
              </Link>
            </Typography>
          </>
        )}
      </SectionCard>
    </Box>
  )
}
