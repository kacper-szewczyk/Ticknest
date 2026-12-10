import { describe, expect, it } from 'vitest'
import { callerKey, projectIdFromEnv, publicUrl, resolvePublicBaseUrl } from '../../functions/src/mcp/baseUrl'
import {
  authorizationRedirect,
  composeToken,
  hashSecret,
  isAllowedRedirectUri,
  newSecret,
  parseToken,
  secretMatches,
} from '../../functions/src/mcp/tokens'

const CONTEXT = { isEmulator: false, projectId: 'acme-time', region: 'europe-west1' }

describe('MCP tokens', () => {
  it('round-trips a token through its grant ID and secret', () => {
    const secret = newSecret()
    expect(parseToken(composeToken('grant_1', secret))).toEqual({ grantId: 'grant_1', secret })
  })

  it('rejects malformed tokens', () => {
    for (const token of ['', 'no-dot', '.secret', `bad/id.${newSecret()}`, 'grant.short', `a.${newSecret()}x`]) {
      expect(parseToken(token)).toBeNull()
    }
  })

  it('matches a secret only against its own hash', () => {
    const secret = newSecret()
    expect(secretMatches(secret, hashSecret(secret))).toBe(true)
    expect(secretMatches(newSecret(), hashSecret(secret))).toBe(false)
    expect(secretMatches(secret, undefined)).toBe(false)
    expect(secretMatches(secret, 'not-a-hash')).toBe(false)
  })
})

describe('MCP redirect URIs', () => {
  it('allows HTTPS, loopback HTTP and private-use schemes', () => {
    for (const uri of [
      'https://claude.ai/api/mcp/auth_callback',
      'http://127.0.0.1:33418/callback',
      'http://localhost:6274/oauth/callback',
      'cursor://anysphere.cursor-retrieval/oauth/callback',
    ]) {
      expect(isAllowedRedirectUri(uri)).toBe(true)
    }
  })

  it('refuses script, local and non-loopback HTTP targets', () => {
    for (const uri of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      'data:text/html,hi',
      'vbscript:msgbox',
      'file:///etc/passwd',
      'http://attacker.example/callback',
      'https://example.com/callback#fragment',
      'not a url',
    ]) {
      expect(isAllowedRedirectUri(uri)).toBe(false)
    }
  })

  it('adds the code or error and keeps the client state and query', () => {
    const approved = new URL(authorizationRedirect('https://app.example/cb?x=1', { code: 'c0de' }, 'st'))
    expect(Object.fromEntries(approved.searchParams)).toEqual({ x: '1', code: 'c0de', state: 'st' })
    const denied = new URL(authorizationRedirect('https://app.example/cb', { error: 'access_denied' }, null))
    expect(Object.fromEntries(denied.searchParams)).toEqual({ error: 'access_denied' })
  })
})

describe('resolvePublicBaseUrl', () => {
  it('serves the Functions URL under /mcp', () => {
    const base = resolvePublicBaseUrl({ ...CONTEXT, host: 'europe-west1-acme-time.cloudfunctions.net' })
    expect(base?.href).toBe('https://europe-west1-acme-time.cloudfunctions.net/mcp')
    expect(publicUrl(base!, '/token')).toBe('https://europe-west1-acme-time.cloudfunctions.net/mcp/token')
  })

  it('serves the Cloud Run URL at its root', () => {
    const base = resolvePublicBaseUrl({ ...CONTEXT, host: 'mcp-abc123-ew.a.run.app' })
    expect(base?.href).toBe('https://mcp-abc123-ew.a.run.app/')
    expect(publicUrl(base!, '/token')).toBe('https://mcp-abc123-ew.a.run.app/token')
  })

  it('refuses any other host, so a forged Host header cannot move the endpoints', () => {
    for (const host of [
      undefined,
      'evil.example',
      'us-central1-acme-time.cloudfunctions.net',
      'europe-west1-other.cloudfunctions.net',
      'other-abc.a.run.app',
      'europe-west1-acme-time.cloudfunctions.net:8080',
      'europe-west1-acme-time.cloudfunctions.net/evil',
    ]) {
      expect(resolvePublicBaseUrl({ ...CONTEXT, host })).toBeNull()
    }
  })

  it('uses the emulator path only in the emulator and only on loopback', () => {
    const emulator = { ...CONTEXT, isEmulator: true }
    expect(resolvePublicBaseUrl({ ...emulator, host: '127.0.0.1:5001' })?.href).toBe(
      'http://127.0.0.1:5001/acme-time/europe-west1/mcp',
    )
    expect(resolvePublicBaseUrl({ ...emulator, host: 'evil.example:5001' })).toBeNull()
    expect(resolvePublicBaseUrl({ ...CONTEXT, host: '127.0.0.1:5001' })).toBeNull()
  })
})

describe('callerKey', () => {
  it('uses the address Google appended, not one the client sent', () => {
    expect(callerKey('1.1.1.1, 203.0.113.9', '10.0.0.1')).toBe('203.0.113.9')
    expect(callerKey(undefined, '10.0.0.1')).toBe('10.0.0.1')
    expect(callerKey(undefined, undefined)).toBe('unknown')
  })
})

describe('projectIdFromEnv', () => {
  it('prefers GCLOUD_PROJECT and falls back to FIREBASE_CONFIG', () => {
    expect(projectIdFromEnv({ GCLOUD_PROJECT: 'acme', FIREBASE_CONFIG: '{"projectId":"other"}' })).toBe('acme')
    expect(projectIdFromEnv({ FIREBASE_CONFIG: '{"projectId":"acme"}' })).toBe('acme')
    expect(projectIdFromEnv({ FIREBASE_CONFIG: 'not json' })).toBe('')
    expect(projectIdFromEnv({})).toBe('')
  })
})
