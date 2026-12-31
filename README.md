# Careers admin backend

Express 5 + TypeScript + Prisma + PostgreSQL. The backend of the admin panel (`diwine_careers_admin`). Its own database
holds only the admin sign-ins. Jobs and applications live with each website, and this backend passes requests on:

| Website | Its backend | Port | Database |
|---|---|---|---|
| House of Rey | `houseOfRey_backend` | 5201 | `house_of_rey` |
| Diwine Code | `diwineCode_backend` | 5202 | `diwine_code` |

The websites never call this backend. They call their own.

## Run it locally

1. Set up and start both website backends first (see their READMEs).
2. Copy `.env.example` to `.env` and fill in `DATABASE_URL`, `JWT_SECRET` and the two
   `*_API_KEY` values. Each key must equal `ADMIN_API_KEY` in that website backend's `.env`.
3. Run:

```bash
npm install
npm run db:deploy   # creates the database (if missing) and its table
npm run dev         # http://localhost:5200
```

The first start on an empty database creates the sign-in `admin` with the password `123`. Change it on the Account page.
To start with your own sign-in instead, fill in the three `SEED_ADMIN_*` values and run `npm run db:seed` before the first start.

`npm test` needs `TEST_DATABASE_URL`. It empties that database.

## Endpoints

| Path | Who | What |
|---|---|---|
| `/api/auth/login`, `logout`, `me`, `password` | admin | session cookie |
| `/api/admin/jobs`, `applications`, `stats` | admin | everything the admin panel uses, read from and written to the website backends |

## Going live

- Change the default password (`123`) right after the first sign-in: it is in the code, and the panel holds candidates' resumes.
- Set `NODE_ENV=production`. The session cookie then needs HTTPS.
- Set `DIWINE_CODE_API_URL` and `HOUSE_OF_REY_API_URL` to where the website backends run. Use HTTPS if they are on another machine.
- nginx must run on the same machine as this backend and set `X-Forwarded-For`, or the sign-in limit counts everyone as one.

If one website's backend is down, lists of "All websites" show an error naming it. Choose the other website to keep working.
