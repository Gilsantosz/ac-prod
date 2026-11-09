// Posto sem bipagem: quando pedir o motivo da parada. Regras puras, sem relógio global.
export const IDLE_PROMPT_MINUTES = 10;
export const IDLE_SNOOZE_MINUTES = 15;

/** Visível quando o posto está ativo, sem parada aberta e sem leitura há `threshold` minutos. */
export function collectionIdleState({ now = Date.now(), lastActivityAt, snoozedUntil = 0, blocked = false, thresholdMinutes = IDLE_PROMPT_MINUTES }) {
  const last = Number(lastActivityAt);
  if (!Number.isFinite(last) || last <= 0) return { visible: false, minutes: 0 };
  const minutes = Math.max(0, Math.floor((now - last) / 60000));
  return { visible: !blocked && minutes >= thresholdMinutes && now >= snoozedUntil, minutes };
}

/** Valor de <input type="datetime-local"> no fuso do navegador. */
export function toLocalDateTimeInput(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = number => String(number).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
