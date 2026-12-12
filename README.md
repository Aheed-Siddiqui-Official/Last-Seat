# Last Seat Cinema: Doomsday

A small ticket reservation project that demonstrates ACID behavior. It is a fan-made fictional event for a class demo, not an official movie or ticket service.

## Run locally

You only need Node.js; PostgreSQL is optional for local UI testing.

```powershell
npm install
npm start
```

Open http://localhost:3000. Without `DATABASE_URL`, the app uses in-memory demo storage. Bookings work, but reset whenever the server restarts.

## Use PostgreSQL

Set `DATABASE_URL` to a PostgreSQL connection string before starting the server. On startup, the app creates its two tables and seeds three showtimes. The server uses a database transaction and locks the selected showtime while checking and inserting seats. A unique database constraint also prevents two reservations from claiming the same seat. To require SSL for your database connection, set `PGSSL=true`.

PowerShell example:

```powershell
$env:DATABASE_URL = "your-postgres-connection-string"
$env:PGSSL = "true"
npm start
```

Never commit a real connection string or add it to frontend code.

## Deploy on Render

1. Push this folder to a GitHub repository.
2. In Render, create a managed PostgreSQL database and a Node web service connected to the repository.
3. Set the web service build command to `npm install` and start command to `npm start`.
4. Add `DATABASE_URL` as an environment variable, using the database's **Internal Database URL**. If using an external URL that requires SSL, also set `PGSSL` to `true`.
5. Deploy. The app creates its tables and starter showtimes on first launch.

PostgreSQL plans and pricing change; check Render's current database pricing before creating one. Do not rely on demo mode for persistent bookings.

## Project walkthrough

- **Atomicity:** all seats in one reservation are inserted together or rolled back together.
- **Consistency:** input validation, seat limits, foreign keys, and a unique `(showtime_id, seat_code)` constraint keep bookings valid.
- **Isolation:** `SELECT ... FOR UPDATE` serializes reservations for a showtime, so competing requests cannot both claim an already-taken seat.
- **Durability:** committed reservations remain in PostgreSQL after the app restarts.

The booking amount is a display-only estimate; there is no payment processing or personal data beyond the entered name.
