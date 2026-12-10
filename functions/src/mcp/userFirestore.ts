import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app'
import { CustomProvider, initializeAppCheck } from 'firebase/app-check'
import { connectAuthEmulator, getAuth, signInWithCustomToken } from 'firebase/auth'
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore/lite'
import { getAppCheck } from 'firebase-admin/app-check'
import { getAuth as getAdminAuth } from 'firebase-admin/auth'
import { projectIdFromEnv } from './baseUrl'

/** A signed-in session is kept this long after its last use, then closed. */
const SESSION_IDLE_MS = 30 * 60 * 1000

type Session = { app: FirebaseApp; firestore: Firestore }

const sessions = new Map<string, Promise<Session>>()
const lastUsed = new Map<string, number>()

export type UserFirestoreConfig = {
  projectId: string
  /** The web app's API key, needed to sign in with a custom token. */
  apiKey: string
  /** The web app's ID; when set, requests carry App Check tokens so enforced App Check on Firestore still passes. */
  appCheckAppId?: string
  /** `host:port` of the Auth and Firestore emulators, when running in the Emulator Suite. */
  authEmulatorHost?: string
  firestoreEmulatorHost?: string
}

async function openSession(uid: string, config: UserFirestoreConfig): Promise<Session> {
  const app = initializeApp(
    {
      apiKey: config.apiKey,
      projectId: config.projectId,
      ...(config.appCheckAppId ? { appId: config.appCheckAppId } : {}),
    },
    `mcp-user-${uid}`,
  )
  try {
    if (config.appCheckAppId && !config.firestoreEmulatorHost) {
      const appId = config.appCheckAppId
      initializeAppCheck(app, {
        provider: new CustomProvider({
          getToken: async () => {
            const { token, ttlMillis } = await getAppCheck().createToken(appId)
            return { token, expireTimeMillis: Date.now() + ttlMillis }
          },
        }),
        isTokenAutoRefreshEnabled: true,
      })
    }
    const auth = getAuth(app)
    const firestore = getFirestore(app)
    if (config.authEmulatorHost)
      connectAuthEmulator(auth, `http://${config.authEmulatorHost}`, { disableWarnings: true })
    if (config.firestoreEmulatorHost) {
      const [host, port] = config.firestoreEmulatorHost.split(':')
      connectFirestoreEmulator(firestore, host, Number(port))
    }
    // The session signs in as the user, so firestore.rules decide every read and write exactly as in the web app.
    await signInWithCustomToken(auth, await getAdminAuth().createCustomToken(uid))
    return { app, firestore }
  } catch (error) {
    await deleteApp(app)
    throw error
  }
}

async function closeIdleSessions(now: number): Promise<void> {
  for (const [uid, usedAt] of lastUsed) {
    if (now - usedAt < SESSION_IDLE_MS) continue
    const session = sessions.get(uid)
    sessions.delete(uid)
    lastUsed.delete(uid)
    if (session) await session.then(({ app }) => deleteApp(app)).catch(() => undefined)
  }
}

/** A Firestore client signed in as the user, reused across requests while the function instance stays warm. */
export async function firestoreAsUser(uid: string, config: UserFirestoreConfig): Promise<Firestore> {
  const now = Date.now()
  await closeIdleSessions(now)
  let session = sessions.get(uid)
  if (!session) {
    session = openSession(uid, config)
    sessions.set(uid, session)
    // A failed sign-in is not cached, so the next request tries again.
    session.catch(() => {
      if (sessions.get(uid) === session) sessions.delete(uid)
      lastUsed.delete(uid)
    })
  }
  lastUsed.set(uid, now)
  return (await session).firestore
}

/** The configuration from the function's environment. */
export function userFirestoreConfigFromEnv(env: NodeJS.ProcessEnv = process.env): UserFirestoreConfig {
  const projectId = projectIdFromEnv(env)
  const isEmulator = env.FUNCTIONS_EMULATOR === 'true'
  return {
    projectId,
    apiKey: env.WEB_API_KEY || (isEmulator ? 'demo-api-key' : ''),
    appCheckAppId: env.WEB_APP_ID || undefined,
    authEmulatorHost: isEmulator ? env.FIREBASE_AUTH_EMULATOR_HOST : undefined,
    firestoreEmulatorHost: isEmulator ? env.FIRESTORE_EMULATOR_HOST : undefined,
  }
}
