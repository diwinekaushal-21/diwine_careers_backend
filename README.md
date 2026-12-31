# Careers API

Express 5 + TypeScript + Prisma + PostgreSQL. One API for the careers pages of Diwine Code (`diwine_codes`) and
House of Rey, and for the admin panel (`diwine_careers_admin`). Each job belongs to one of the two sites.

## Run it locally

1. Create the databases: `createdb -U postgres diwine_careers` and, for the tests, `createdb -U postgres diwine_careers_test`.
2. Copy `.env.example` to `.env` and fill in `DATABASE_URL`, `JWT_SECRET` and the three `SEED_ADMIN_*` values.
3. Run:

```bash
npm install
npm run db:deploy   # creates the tables
npm run db:seed     # creates the first admin sign-in
npm run dev         # http://localhost:5200
```

`npm test` needs `TEST_DATABASE_URL`. It empties that database.

## Endpoints

| Path | Who | What |
|---|---|---|
| `GET /api/public/jobs?site=DIWINE_CODE` | anyone | open jobs of one site (`HOUSE_OF_REY` for the other) |
| `GET /api/public/jobs/:slug?site=` | anyone | one open job |
| `POST /api/public/jobs/:slug/apply?site=` | anyone | apply: form data with a `resume` file (PDF or Word, 5 MB) |
| `/api/auth/login`, `logout`, `me`, `password` | admin | session cookie |
| `/api/admin/jobs`, `applications`, `stats` | admin | everything the admin panel uses |

## Going live

- Set `NODE_ENV=production`. The session cookie then needs HTTPS.
- Set `CORS_ORIGINS` to the real website addresses, for example `https://example.com`.
- Resumes are saved in `UPLOAD_DIR` on the server's disk. Back it up, and keep it outside any folder nginx serves.
- nginx must allow uploads: `client_max_body_size 6m;`. It must run on the same machine as the API and set
  `X-Forwarded-For`, or the rate limits count all visitors as one.
