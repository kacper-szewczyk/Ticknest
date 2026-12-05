# Instructions for AI agents

Tickness is a self-hosted time tracker: a React and Vite web app with Firebase Auth, Firestore and Cloud Functions. Each team runs it in its own Firebase project.

## Deploying Tickness

When you are asked to deploy, set up or self-host Tickness, follow [DEPLOY.md](DEPLOY.md). It lists the commands to run and the steps where you must stop for the human, such as the Firebase sign-in, the Blaze plan and the sign-in providers.

## Changing the code

- Follow [CONTRIBUTING.md](CONTRIBUTING.md) for setup and tests, and [CODING_STANDARDS.md](CODING_STANDARDS.md) for code and docs.
- Develop against the Firebase emulators (`npm run dev` with the `.env.local` from `.env.example`), never against a real project.
- Before you hand a change over, run `npm run format`, `npm run lint`, `npm run typecheck`, `npm test` and `npm run build`. When you change `firestore.rules` or a callable, also run `npm run test:emulators` and update [the rules test matrix](docs/firestore-rules-test-matrix.md).
- Use Conventional Commit messages (`feat: …`, `fix: …`, `docs: …`). Pull requests are squash-merged, and release-please reads the title.
