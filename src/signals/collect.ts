import type { Sink, Span, WideEvent } from "./signal.js"

/** Keep every signal in memory, to look at in a test. */
export type Collected = Required<Sink> & { readonly events: WideEvent[]; readonly spans: Span[] }

export function collect(): Collected {
  const events: WideEvent[] = []
  const spans: Span[] = []
  return { events, spans, event: (event) => events.push(event), span: (span) => spans.push(span) }
}

/** Print one line of JSON for each attempt. Most hosts can search these as they are. */
export function lines(write: (line: string) => unknown = console.log): Sink {
  return { event: (event) => write(JSON.stringify(event)) }
}
