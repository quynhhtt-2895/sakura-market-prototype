# Supabase

This directory holds the local configuration for your Supabase project, along with the migrations, functions, and seed data you add over time. Commit it to version control, but leave out local CLI state such as `.temp/` and any file with secrets, like `functions/.env`.

Run `supabase --help` to see what the CLI can do, or read the [local development guide](https://supabase.com/docs/guides/local-development).

[Supabase](https://supabase.com) is an open source Postgres development platform.

## This project

- Apply migrations to the hosted project with `supabase db push --remote` (CLI 3.x; plain `db push` targets the local stack).
- Every write is a `SECURITY DEFINER` function that checks the caller's role; tables are read-only through RLS, and only for active accounts.
- Adding a function: revoke execute from `public`, `anon` and `authenticated`, then grant `authenticated` only the entry points the API calls (see the end of `migrations/20261228000007_review_fixes.sql`). List the action in `src/lib/business-actions.ts`; `npm test` fails when code and migrations disagree.
- `demo_reset_data()` rebuilds the mock data and wipes the audit log. Service key only: `node --env-file=.env.local scripts/reset-demo-data.mjs --yes`.
- `config.jsonc` is the local-stack template. It differs from the hosted project in several unrelated settings, so run `supabase config diff` before any `supabase config push`. New-user signup is switched off on the hosted project.
