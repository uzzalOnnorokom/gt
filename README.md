# Govt IT Exam

Signed-in users create timed MCQ exams from the Bangladesh government IT question bank, take them, and review their history and topic accuracy. The UI is in Bangla and English.

Everything runs on Cloudflare's free plan: one Worker serves the React app and the Hono API (`/api/*`, `/auth/*`), and D1 holds the questions and the users' exams. Sign-in uses Google OAuth; the session is a signed cookie.

The questions come from `../govt-it-question-bank`. `migrations/0001_question_bank.sql` and `migrations/0002_exams.sql` are copies of its `schema.sql` and `exam-schema.sql`.

## Run locally

Needs Node.js 22.19 or newer.

1. `npm install`
2. Open `.dev.vars` and set `GOOGLE_CLIENT_SECRET` to the client secret from Google Cloud. `SESSION_SECRET` is already filled with a random value. This file is git-ignored.
3. Create the local database and load the questions:
   ```powershell
   npm run db:migrate:local
   npm run db:sync:local
   ```
4. `npm run dev`, then open http://localhost:8787.

The Google client must list `http://localhost:8787/auth/google/callback` as an authorized redirect URI. While the Google app is in Testing, only its test users can sign in.

## Add or correct questions

Import into the question bank as its README describes, then run `npm run db:sync:local` or `npm run db:sync:remote`. The sync upserts by topic slug, `exam_key`, and `question_hash`. A corrected answer re-scores past attempts. Questions removed from the bank stay in D1. A question whose prompt or options change gets a new hash, so it is added as a new question and the old one stays.

## Deploy

1. `npx wrangler login`
2. `npx wrangler d1 create govt-it-exam`, then copy the printed `database_id` into `wrangler.jsonc`.
3. Create the tables and load the questions:
   ```powershell
   npm run db:migrate:remote
   npm run db:sync:remote
   ```
4. `npm run deploy`. Note the `https://govt-it-exam.<subdomain>.workers.dev` URL it prints.
5. Set the secrets. Each command asks for the value. Use a new random `SESSION_SECRET` for production:
   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   npx wrangler secret put SESSION_SECRET
   ```
6. In Google Cloud, under Google Auth Platform → Clients, add `https://govt-it-exam.<subdomain>.workers.dev/auth/google/callback` as a redirect URI. To let anyone sign in, choose Audience → Publish app.

## Free plan limits

D1's free plan allows about 100,000 row writes a day. Starting an attempt writes one row for each question. Answers are saved in batches every few seconds, and only changed answers are sent. A day therefore supports roughly a few hundred attempts. Attempts past their deadline are closed when their owner next loads the app.

## Checks

`npm run typecheck` checks the Worker and the client. `npm run build` builds both.
