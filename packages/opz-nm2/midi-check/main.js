const $ = (id) => document.getElementById(id);
const enable = $('enable');
const input = $('input');
const status = $('status');
const heldView = $('held');
const ccView = $('cc');
const log = $('log');
const download = $('download');
const held = new Set();
const ccs = new Map();
const messages = [];
let access;
let selected;

function renderState() {
  heldView.textContent = [...held].join(', ') || 'None';
  ccView.textContent = [...ccs].map(([key, value]) => `${key}: ${value}`).join(' | ') || 'None';
}

function clearState() {
  held.clear();
  ccs.clear();
  renderState();
}

function describe(data) {
  const [byte, a, b] = data;
  if (byte === undefined) return 'Empty message';
  if (byte >= 0xf0) return `System message (0x${byte.toString(16).toUpperCase()})`;
  const channel = (byte & 15) + 1;
  const type = byte & 0xf0;
  if (data.length >= 3 && (type === 0x90 || type === 0x80)) {
    const key = `Ch ${channel} note ${a}`;
    const on = type === 0x90 && b !== 0;
    if (on) held.add(key); else held.delete(key);
    return `${on ? 'Note on' : 'Note off'} · ${key} · velocity ${b}`;
  }
  if (data.length >= 3 && type === 0xb0) {
    const key = `Ch ${channel} CC ${a}`;
    ccs.set(key, b);
    return `${key} · value ${b}`;
  }
  return `Channel ${channel} · status 0x${byte.toString(16).toUpperCase()}`;
}

function receive(event) {
  const bytes = [...event.data];
  const row = {
    time: event.timeStamp.toFixed(2),
    raw: bytes.map((byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join(' '),
    description: describe(bytes),
  };
  messages.unshift(row);
  if (messages.length > 1000) messages.pop();
  renderState();
  const tr = document.createElement('tr');
  for (const value of [row.time, row.raw, row.description]) {
    const cell = document.createElement('td');
    cell.textContent = value;
    tr.append(cell);
  }
  if (messages.length === 1) log.replaceChildren();
  log.prepend(tr);
  while (log.children.length > 1000) log.lastElementChild.remove();
  download.disabled = false;
}

function selectInput(id) {
  if (selected) selected.onmidimessage = null;
  selected = access.inputs.get(id);
  clearState();
  if (selected && selected.state === 'connected') {
    selected.onmidimessage = receive;
    status.textContent = `Listening to ${selected.name || 'unnamed input'}.`;
  } else {
    selected = undefined;
    status.textContent = 'Select a connected MIDI input.';
  }
}

function refreshInputs() {
  const previous = selected?.id || input.value;
  input.replaceChildren(new Option('Select an input', ''));
  for (const port of access.inputs.values()) {
    if (port.state === 'connected') input.add(new Option(port.name || 'Unnamed input', port.id));
  }
  input.disabled = false;
  if (previous && access.inputs.get(previous)?.state === 'connected') {
    input.value = previous;
    if (selected !== access.inputs.get(previous)) selectInput(previous);
  } else {
    input.value = '';
    selectInput('');
  }
}

enable.addEventListener('click', async () => {
  if (!navigator.requestMIDIAccess) {
    status.textContent = 'Web MIDI is unavailable. Use Chrome or Edge on localhost or HTTPS.';
    return;
  }
  try {
    access = await navigator.requestMIDIAccess();
    access.onstatechange = refreshInputs;
    refreshInputs();
    enable.disabled = true;
    enable.textContent = 'MIDI enabled';
  } catch (error) {
    status.textContent = `MIDI access failed: ${error.message}`;
  }
});
input.addEventListener('change', () => selectInput(input.value));
$('clear').addEventListener('click', () => {
  messages.length = 0;
  clearState();
  log.replaceChildren();
  const tr = document.createElement('tr');
  const td = document.createElement('td');
  td.colSpan = 3;
  td.textContent = 'No messages received.';
  tr.append(td);
  log.append(tr);
  download.disabled = true;
});
download.addEventListener('click', () => {
  const csv = ['time_ms,raw_hex,description', ...messages.slice().reverse().map((row) =>
    [row.time, row.raw, row.description].map((value) => `"${value.replaceAll('"', '""')}"`).join(','))].join('\n');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'nm2-midi-observations.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
