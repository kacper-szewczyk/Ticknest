# Deploy Tickness (for AI agents)

This file is a runbook for a coding agent (Claude Code, Cursor, Codex and others) that is asked to "deploy Tickness". Follow it from a fresh clone of this repository to a running Tickness in the user's own Firebase project. The web app is served from Firebase Hosting.

In Claude Code, `/deploy-tickness` runs this file as a skill (`.claude/skills/deploy-tickness/SKILL.md`). A copy of the same skill ships as the `tickness` Claude Code plugin (`plugins/tickness/`, kept identical by `tests/unit/deploy-doc.test.ts`), which clones the repository first when it runs outside a clone. People who deploy by hand can run the guided `npm run setup` instead. It does the same steps interactively (see [Guided setup](docs/operations.md#guided-setup)). This file lists the same steps as non-interactive commands, because an agent usually cannot answer the script's prompts.

## Rules for the agent

- **Stop at every 🧑 step.** These need the human: a browser sign-in, the Firebase console or a decision that costs money or can't be undone. Tell the human exactly what to do, give the link, and wait until they say it's done. Never guess their answer.
- **Ask before each ⚠️ step.** Show the command and the project ID, and run it only after the human says yes.
- **Never sign in for the human** and never ask for passwords, tokens or service-account keys. Tickness needs none of them in files. The `VITE_*` values are public web config.
- **Run every Firebase command with `--project <project-id>`**, so the command can't reach another project that `.firebaserc` or a past `firebase use` selected.
- **If a command waits for input**, stop it and ask the human to run it in their own terminal. Then continue.
- **Don't change application code** to make a deploy pass. Report the error and the command that failed.

Replace `<project-id>` and `<region>` below with the values from steps 2 and 4.

## 1. Prerequisites

Check these and report anything missing:

```sh
node --version   # must match "engines" in package.json: 22.12+, 24 or 26
npm --version
```

Install dependencies, which include the Firebase CLI:

```sh
npm install
npm --prefix functions install
```

🧑 **The human signs in to the Firebase CLI.** Check first:

```sh
npx firebase login:list
```

If it lists no account, ask the human to run `npx firebase login` in their own terminal. It opens a browser. Continue when `login:list` shows their account.

The [gcloud CLI](https://cloud.google.com/sdk/docs/install) is optional. With it, the agent can link billing in step 3 and turn on the Firestore API in step 4.

## 2. Firebase project

List the human's projects:

```sh
npx firebase projects:list --json --non-interactive
```

🧑 **Ask the human** whether to use one of these projects or create a new one. Use a project only for Tickness. A project ID is 6–30 lowercase letters, digits or hyphens. It starts with a letter, doesn't end with a hyphen, and is global, so a new ID may already be taken.

⚠️ To create a new project:

```sh
npx firebase projects:create <project-id> --display-name Tickness
```

If it fails because the terms of service were not accepted, ask the human to open the [Firebase console](https://console.firebase.google.com/) once, accept the terms, then retry.

Select the project for this clone. `.firebaserc` is ignored by Git:

```sh
npx firebase use <project-id>
```

## 3. Billing (Blaze plan)

Cloud Functions only deploy on the Blaze (pay-as-you-go) plan. A small team usually stays within the no-cost quotas, but usage beyond them is billed. Explain this to the human before this step (see [Costs](docs/operations.md#costs)).

Check whether billing is already on (needs gcloud):

```sh
gcloud billing projects describe <project-id> --format="value(billingEnabled)"
```

🧑 **If it is not on**, linking a billing account is the human's decision. Either:

- the human upgrades the project to Blaze at `https://console.firebase.google.com/project/<project-id>/usage/details`, or
- ⚠️ with gcloud, list the accounts with `gcloud billing accounts list --filter=open=true`. The human picks one, and after their yes run `gcloud billing projects link <project-id> --billing-account=<account-id>`.

If linking fails because the billing account has reached its limit of linked projects, nothing has changed. 🧑 Tell the human. They can unlink a project they no longer use at [Billing → Account management](https://console.cloud.google.com/billing/projects), link another billing account, or ask Google for a [higher quota](https://support.google.com/code/contact/billing_quota_increase). ⚠️ Unlink another project only after the human names it and says yes, because its paid services stop.

🧑 **Ask the human to set a budget alert** now at [Billing → Budgets & alerts](https://console.cloud.google.com/billing/budgets), for example $5 a month. An alert sends email but does not cap spending. [Set a budget alert](docs/operations.md#set-a-budget-alert) has the steps.

## 4. Region and Firestore database

Check whether the project already has a database:

```sh
npx firebase firestore:databases:list --project <project-id> --json --non-interactive
```

If the `(default)` database exists, use its `locationId` as `<region>` and skip the create command. A new project may answer with an error here because the Firestore API is not on yet. Treat that as "no database".

🧑 **Otherwise, ask the human for a region.** The database location can't be changed later. Suggest `europe-central2` (Warsaw) for Polish and EU users, `europe-west1` for the rest of Europe, and `us-central1` for the US. Use one region such as `europe-central2`, not a multi-region such as `eur3`, because the same value is the Functions region.

A new project doesn't have the Cloud Firestore API on, and the create command then fails with `HTTP Error: 403, Cloud Firestore API has not been used in project <project-id>`. Turn the API on first. It costs nothing, and it does nothing if the API is already on:

```sh
gcloud services enable firestore.googleapis.com --project <project-id>
```

Without gcloud, ask the human to click **Enable** at `https://console.cloud.google.com/apis/library/firestore.googleapis.com?project=<project-id>`.

⚠️ Create the database:

```sh
npx firebase firestore:databases:create "(default)" --location <region> --project <project-id>
```

## 5. Sign-in providers

🧑 **The human turns on sign-in in the console.** The Firebase CLI can't do this. Send them to `https://console.firebase.google.com/project/<project-id>/authentication/providers`. If Authentication asks them to get started first, they click **Get started**. Then they enable:

- **Email/Password** (required).
- **Google** (optional). It may ask them to set up the OAuth consent screen.

Continue when they confirm.

## 6. Configuration files

Find the web app, or create one if `apps:list` returns none:

```sh
npx firebase apps:list WEB --project <project-id> --json --non-interactive
npx firebase apps:create WEB Tickness --project <project-id>
```

If `apps:create` asks for a Hosting site, accept the default. Then read the web app's public config, using the `appId` from `apps:list`:

```sh
npx firebase apps:sdkconfig WEB <app-id> --project <project-id> --json --non-interactive
```

Create `.env.production.local` from `.env.example`. Production builds read it, so `.env.local` and `npm run dev` keep using the emulators. Set these keys and keep the rest of the file:

```sh
VITE_USE_FIREBASE_EMULATORS=false
VITE_FIREBASE_API_KEY=<apiKey>
VITE_FIREBASE_AUTH_DOMAIN=<authDomain>
VITE_FIREBASE_PROJECT_ID=<projectId>
VITE_FIREBASE_APP_ID=<appId>
VITE_FIREBASE_FUNCTIONS_REGION=<region>
VITE_DEMO_MODE=false
```

Create `functions/.env` from `functions/.env.example` and set:

```sh
FUNCTIONS_REGION=<region>
```

The two regions must match, or the web app calls Functions in the wrong region. If either file already exists, show the human each value you would change and ask first. Both files are ignored by Git; don't commit them.

Leave the optional features off for the first deploy: demo mode, App Check, the MCP server and the feature flags. The human can turn them on later with [docs/operations.md](docs/operations.md).

## 7. Build and deploy

Build the web app:

```sh
npm run build
```

⚠️ Show the human the project ID and the targets, then deploy after their yes:

```sh
npx firebase deploy --only hosting,firestore:rules,firestore:indexes,functions --project <project-id>
```

The first deploy turns on the Google Cloud APIs that Functions need and can take several minutes. If it fails with a permission or "API not enabled" error right after the APIs were turned on, wait a minute and run it once more. If it fails again, stop and report the error.

The first deploy can also end with `Functions successfully deployed but could not set up cleanup policy in location <region>`. In a terminal the Firebase CLI asks about this policy, but a non-interactive run stops before it releases Hosting. The policy deletes old Functions container images, so they don't build up as a storage bill. ⚠️ After the human's yes, set it and run the same deploy again. Functions that haven't changed are skipped:

```sh
npx firebase functions:artifacts:setpolicy --location <region> --project <project-id>
```

## 8. Check the deploy

The site is at `https://<project-id>.web.app`. Check that it serves this build:

```sh
node scripts/smoke-check.mjs https://<project-id>.web.app "$(node -p "require('./package.json').version")"
```

It passes when the page returns HTTP 200, its version tag matches `package.json`, and its entry script loads. It retries for about a minute while Hosting starts serving the release.

Then check that the backend deployed:

```sh
npx firebase functions:list --project <project-id>
```

🧑 **The human signs up** at the site. The first account creates the first workspace. If they can sign in and start a timer, Tickness works.

## 9. Report back

Tell the human:

- the site URL and the project ID,
- the region,
- what they still have to do: the budget alert if they skipped it, and inviting their team,
- where the optional features are: App Check, backups, a custom domain, deploying from GitHub Actions and the MCP server for AI agents, all in [docs/operations.md](docs/operations.md).

## Serving the web app from Vercel instead

Only if the human asks for Vercel. Do steps 1–6, but in step 7 skip `npm run build` and leave `hosting` out of the deploy targets:

```sh
npx firebase deploy --only firestore:rules,firestore:indexes,functions --project <project-id>
```

Then follow [Hosting the web app on Vercel](docs/operations.md#hosting-the-web-app-on-vercel-optional). The `VITE_*` values in `.env.production.local` become Vercel environment variables. The human must add the Vercel domain to the authorized domains at `https://console.firebase.google.com/project/<project-id>/authentication/settings`, or Google sign-in fails. Run the smoke check in step 8 against the Vercel URL.

## Keeping this file current

`scripts/setup.mjs` and the [setup guide](docs/operations.md) describe the same steps. When you change one of them, change this file too. The `/deploy-tickness` skill only points here, so it needs no change. `tests/unit/deploy-doc.test.ts` fails when this file is missing a deploy target, an env key or a file name that the setup script uses.
