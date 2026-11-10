export function localInput(iso: string, timezone: string) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso));
  const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
export function localDateTimeToISO(value: string, timezone: string) {
  if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(value)) throw new Error('Selecione uma data e um horário.');
  const nominal = Date.parse(value + ':00Z'); let instant = nominal;
  for (let i=0; i<3; i++) {
    const local = Date.parse(localInput(new Date(instant).toISOString(), timezone) + ':00Z');
    instant += nominal - local;
  }
  const iso = new Date(instant).toISOString();
  if (localInput(iso, timezone) !== value) throw new Error('Este horário não existe no fuso selecionado.');
  return iso;
}
