// Unity -> React event transport (docs/api-contract.md, section 6).
// Unity dispatches CustomEvent("reflexlab", { detail: { type, payload } }) on its canvas,
// where payload is a JSON string or "" when the event has none.

export const UNITY_EVENT_NAME = 'reflexlab'

/** GameObject that receives React -> Unity messages via SendMessage. */
export const BRIDGE_GAME_OBJECT = 'GameBridge'

export type GameEvent = {
  type: string
  /** Parsed JSON payload; null when the event carries none. */
  payload: unknown
}

export type ParseResult = { ok: true; event: GameEvent } | { ok: false; error: string }

/**
 * Validate the transport envelope and parse its JSON payload.
 * Payload *content* (e.g. the sessionCompleted schema) is validated by the consumer.
 */
export function parseGameEvent(detail: unknown): ParseResult {
  if (typeof detail !== 'object' || detail === null) {
    return { ok: false, error: 'Event detail is not an object' }
  }
  const { type, payload } = detail as { type?: unknown; payload?: unknown }
  if (typeof type !== 'string' || type.length === 0) {
    return { ok: false, error: 'Event type is missing' }
  }
  if (typeof payload !== 'string') {
    return { ok: false, error: `Event "${type}" has a non-string payload` }
  }
  if (payload === '') {
    return { ok: true, event: { type, payload: null } }
  }
  try {
    return { ok: true, event: { type, payload: JSON.parse(payload) as unknown } }
  } catch {
    return { ok: false, error: `Event "${type}" has an invalid JSON payload` }
  }
}
