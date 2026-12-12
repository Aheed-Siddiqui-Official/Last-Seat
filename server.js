const express = require('express');
const { Pool } = require('pg');
const { randomUUID } = require('node:crypto');
const path = require('node:path');

const app = express();
const port = process.env.PORT || 3000;
const seatCodes = Array.from({ length: 6 }, (_, row) =>
  Array.from({ length: 6 }, (_, seat) => `${String.fromCharCode(65 + row)}${seat + 1}`)
).flat();
const showtimeSeeds = [
  { id: 'matinee', label: 'Matinee', time: '16:30', capacity: 36 },
  { id: 'prime', label: 'Prime time', time: '19:15', capacity: 36 },
  { id: 'late', label: 'Late show', time: '22:00', capacity: 36 }
];
const pool = process.env.DATABASE_URL
  ? new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : false
    })
  : null;
const memoryBookings = [];

app.use(express.json({ limit: '10kb' }));
app.use(express.static(path.join(__dirname, 'public')));

async function initializeDatabase() {
  if (!pool) return;

  await pool.query(`
    CREATE TABLE IF NOT EXISTS showtimes (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      time_label TEXT NOT NULL,
      capacity INTEGER NOT NULL CHECK (capacity > 0)
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS bookings (
      id BIGSERIAL PRIMARY KEY,
      booking_ref UUID NOT NULL,
      showtime_id TEXT NOT NULL REFERENCES showtimes(id),
      seat_code TEXT NOT NULL,
      attendee TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      UNIQUE (showtime_id, seat_code)
    )
  `);

  for (const showtime of showtimeSeeds) {
    await pool.query(
      `INSERT INTO showtimes (id, label, time_label, capacity)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (id) DO NOTHING`,
      [showtime.id, showtime.label, showtime.time, showtime.capacity]
    );
  }
}

function getMemoryShowtime(showtimeId) {
  return showtimeSeeds.find((showtime) => showtime.id === showtimeId);
}

function getMemoryBookings(showtimeId) {
  return memoryBookings.filter((booking) => booking.showtimeId === showtimeId);
}

app.get('/api/health', (_req, res) => {
  res.json({ mode: pool ? 'postgres' : 'demo' });
});

app.get('/api/showtimes', async (_req, res, next) => {
  try {
    if (!pool) {
      return res.json(showtimeSeeds.map((showtime) => ({
        ...showtime,
        booked: getMemoryBookings(showtime.id).length,
        available: showtime.capacity - getMemoryBookings(showtime.id).length
      })));
    }

    const result = await pool.query(`
      SELECT s.id, s.label, s.time_label AS time, s.capacity,
             COUNT(b.id)::int AS booked,
             (s.capacity - COUNT(b.id))::int AS available
      FROM showtimes s
      LEFT JOIN bookings b ON b.showtime_id = s.id
      GROUP BY s.id
      ORDER BY s.time_label
    `);
    res.json(result.rows);
  } catch (error) {
    next(error);
  }
});

app.get('/api/showtimes/:showtimeId/seats', async (req, res, next) => {
  try {
    const { showtimeId } = req.params;
    if (!getMemoryShowtime(showtimeId)) return res.status(404).json({ error: 'Showtime not found.' });

    if (!pool) {
      return res.json({ reserved: getMemoryBookings(showtimeId).map((booking) => booking.seatCode) });
    }

    const result = await pool.query(
      'SELECT seat_code FROM bookings WHERE showtime_id = $1',
      [showtimeId]
    );
    res.json({ reserved: result.rows.map((row) => row.seat_code) });
  } catch (error) {
    next(error);
  }
});

app.post('/api/bookings', async (req, res, next) => {
  const showtimeId = typeof req.body.showtimeId === 'string' ? req.body.showtimeId : '';
  const attendee = typeof req.body.attendee === 'string' ? req.body.attendee.trim() : '';
  const seats = Array.isArray(req.body.seats) ? [...new Set(req.body.seats)] : [];

  if (!getMemoryShowtime(showtimeId)) return res.status(400).json({ error: 'Choose a valid showtime.' });
  if (attendee.length < 2 || attendee.length > 50) {
    return res.status(400).json({ error: 'Enter a name between 2 and 50 characters.' });
  }
  if (seats.length < 1 || seats.length > 4 || seats.some((seat) => !seatCodes.includes(seat))) {
    return res.status(400).json({ error: 'Choose between 1 and 4 valid seats.' });
  }

  if (!pool) {
    const reserved = new Set(getMemoryBookings(showtimeId).map((booking) => booking.seatCode));
    const conflicts = seats.filter((seat) => reserved.has(seat));
    if (conflicts.length) return res.status(409).json({ error: `Seat ${conflicts.join(', ')} was just booked. Choose another.` });

    const bookingRef = randomUUID();
    for (const seatCode of seats) memoryBookings.push({ bookingRef, showtimeId, seatCode, attendee });
    return res.status(201).json({ bookingRef, showtimeId, seats });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const showtime = await client.query('SELECT id FROM showtimes WHERE id = $1 FOR UPDATE', [showtimeId]);
    if (!showtime.rowCount) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Choose a valid showtime.' });
    }

    const existing = await client.query(
      'SELECT seat_code FROM bookings WHERE showtime_id = $1 AND seat_code = ANY($2::text[])',
      [showtimeId, seats]
    );
    if (existing.rowCount) {
      await client.query('ROLLBACK');
      const conflicts = existing.rows.map((row) => row.seat_code).join(', ');
      return res.status(409).json({ error: `Seat ${conflicts} was just booked. Choose another.` });
    }

    const bookingRef = randomUUID();
    await client.query(
      `INSERT INTO bookings (booking_ref, showtime_id, seat_code, attendee)
        SELECT $1, $2, seat_code, $4 FROM unnest($3::text[]) AS seats(seat_code)`,
      [bookingRef, showtimeId, seats, attendee]
    );
    await client.query('COMMIT');
    res.status(201).json({ bookingRef, showtimeId, seats });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    if (error.code === '23505') {
      return res.status(409).json({ error: 'A selected seat was just booked. Refresh and choose another.' });
    }
    next(error);
  } finally {
    client.release();
  }
});

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: 'Something went wrong. Please try again.' });
});

initializeDatabase()
  .then(() => {
    app.listen(port, () => {
      console.log(`Last Seat is listening on port ${port} (${pool ? 'PostgreSQL' : 'demo'} mode).`);
    });
  })
  .catch((error) => {
    console.error('Could not initialize the database:', error);
    process.exit(1);
  });
