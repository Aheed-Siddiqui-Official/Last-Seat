const PRICE_PER_SEAT = 14;
const showtimeList = document.querySelector('#showtime-list');
const seatMap = document.querySelector('#seat-map');
const availability = document.querySelector('#availability');
const selectedShowLabel = document.querySelector('#selected-show-label');
const selectedSeatsLabel = document.querySelector('#selected-seats');
const attendeeInput = document.querySelector('#attendee');
const totalLabel = document.querySelector('#total');
const reserveButton = document.querySelector('#reserve-button');
const message = document.querySelector('#reservation-message');
const runtimeStatus = document.querySelector('#runtime-status');
const demoNote = document.querySelector('#demo-note');

let showtimes = [];
let activeShowtime = null;
let reservedSeats = new Set();
let selectedSeats = new Set();
let bookingInProgress = false;

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers }
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Request failed.');
  return data;
}

function renderShowtimes() {
  showtimeList.replaceChildren();
  for (const showtime of showtimes) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'showtime-option';
    button.setAttribute('aria-pressed', String(showtime.id === activeShowtime));
    button.innerHTML = `<span class="showtime-name"><strong>${showtime.label}</strong><small>${showtime.time}</small></span><span class="showtime-availability"><b>${showtime.available}</b> seats left</span>`;
    button.addEventListener('click', () => selectShowtime(showtime.id));
    showtimeList.append(button);
  }
}

function renderSeats() {
  seatMap.replaceChildren();
  for (let row = 0; row < 6; row += 1) {
    for (let number = 1; number <= 6; number += 1) {
      const code = `${String.fromCharCode(65 + row)}${number}`;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'seat';
      button.textContent = code;
      button.setAttribute('aria-label', `Seat ${code}${reservedSeats.has(code) ? ', reserved' : selectedSeats.has(code) ? ', selected' : ', available'}`);
      button.setAttribute('aria-pressed', String(selectedSeats.has(code)));
      button.disabled = reservedSeats.has(code) || bookingInProgress;
      if (reservedSeats.has(code)) button.title = 'Already reserved';
      if (selectedSeats.has(code)) button.classList.add('is-selected');
      button.addEventListener('click', () => toggleSeat(code));
      seatMap.append(button);
    }
  }
  const active = showtimes.find((showtime) => showtime.id === activeShowtime);
  availability.textContent = active ? `${active.available} SEATS AVAILABLE` : 'NO SHOWTIME';
  updateOrder();
}

function updateOrder() {
  const active = showtimes.find((showtime) => showtime.id === activeShowtime);
  selectedShowLabel.textContent = active ? `${active.label} · ${active.time}` : 'Select a showtime';
  selectedSeatsLabel.textContent = selectedSeats.size ? [...selectedSeats].sort().join(' · ') : 'Choose seats to begin';
  totalLabel.textContent = `$${selectedSeats.size * PRICE_PER_SEAT}`;
  reserveButton.disabled = bookingInProgress || selectedSeats.size === 0 || !attendeeInput.value.trim();
}

async function refreshShowtimes() {
  showtimes = await api('/api/showtimes');
  if (!activeShowtime || !showtimes.some((showtime) => showtime.id === activeShowtime)) {
    activeShowtime = showtimes[0]?.id || null;
  }
  renderShowtimes();
  await loadSeats();
}

async function loadSeats() {
  if (!activeShowtime) return;
  const data = await api(`/api/showtimes/${activeShowtime}/seats`);
  reservedSeats = new Set(data.reserved);
  for (const seat of [...selectedSeats]) {
    if (reservedSeats.has(seat)) selectedSeats.delete(seat);
  }
  renderShowtimes();
  renderSeats();
}

async function selectShowtime(showtimeId) {
  activeShowtime = showtimeId;
  selectedSeats.clear();
  message.textContent = '';
  message.classList.remove('is-error');
  renderShowtimes();
  try {
    await loadSeats();
  } catch (error) {
    showMessage(error.message, true);
  }
}

function toggleSeat(code) {
  message.textContent = '';
  message.classList.remove('is-error');
  if (selectedSeats.has(code)) {
    selectedSeats.delete(code);
  } else if (selectedSeats.size >= 4) {
    showMessage('Four seats maximum per reservation.', true);
    return;
  } else {
    selectedSeats.add(code);
  }
  renderSeats();
}

function showMessage(text, isError = false) {
  message.textContent = text;
  message.classList.toggle('is-error', isError);
}

async function reserveSeats() {
  if (bookingInProgress) return;
  bookingInProgress = true;
  reserveButton.textContent = 'CONFIRMING...';
  updateOrder();
  try {
    const result = await api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        showtimeId: activeShowtime,
        attendee: attendeeInput.value.trim(),
        seats: [...selectedSeats]
      })
    });
    selectedSeats.clear();
    showMessage(`Confirmed. Ref ${result.bookingRef.slice(0, 8).toUpperCase()} · ${result.seats.join(', ')}`);
    await refreshShowtimes();
  } catch (error) {
    showMessage(error.message, true);
    await loadSeats();
  } finally {
    bookingInProgress = false;
    reserveButton.innerHTML = '<span>RESERVE SEATS</span><span aria-hidden="true">↗</span>';
    renderSeats();
  }
}

attendeeInput.addEventListener('input', updateOrder);
reserveButton.addEventListener('click', reserveSeats);

async function start() {
  try {
    const health = await api('/api/health');
    runtimeStatus.textContent = health.mode === 'postgres' ? 'POSTGRES CONNECTED' : 'DEMO MODE';
    demoNote.hidden = health.mode === 'postgres';
    await refreshShowtimes();
  } catch (error) {
    runtimeStatus.textContent = 'SERVER OFFLINE';
    showMessage(error.message, true);
  }
}

start();
