import { limits, metrics as counter, type Measure } from "./metrics.js"
import type { Sink, Span, WideEvent } from "./signal.js"

type Settings = {
  /** Where your collector or vendor listens, such as http://localhost:4318. */
  readonly url: string
  readonly headers?: Readonly<Record<string, string>>
  /** What this service is called in your tools. */
  readonly service: string
  readonly every?: number
  readonly fetch?: typeof fetch
  readonly onLost?: (error: unknown) => void
}
export type Exporter = Required<Sink> & {
  /** Send what is waiting now. Call it before your process stops. */
  readonly flush: () => Promise<void>
}

const mostWaiting = 5_000

/** Send traces, wide events and metrics to any tool that speaks OpenTelemetry. */
export function otlp({
  url,
  headers = {},
  service,
  every = 5_000,
  fetch: send = fetch,
  onLost,
}: Settings): Exporter {
  const counts = counter()
  const started = nano(Date.now())
  let events: WideEvent[] = []
  let spans: Span[] = []
  let lost = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const about = { resource: { attributes: attributes({ "service.name": service }) } }
  const scope = { name: "typebound" }

  function waitThenSend() {
    timer ??= setTimeout(() => void flush().catch(onLost ?? (() => undefined)), every)
  }

  function keep<T>(waiting: T[], one: T) {
    if (waiting.length < mostWaiting) waiting.push(one)
    else lost += 1
    waitThenSend()
  }

  async function flush() {
    clearTimeout(timer)
    timer = undefined
    const [sentEvents, sentSpans] = [events, spans]
    events = []
    spans = []
    const { attempts, totals } = counts.read()
    const now = nano(Date.now())
    const sums = [
      ...totals.map(({ name, field, total }) => ({
        name: `typebound.${name}.${field}`,
        points: [{ attributes: [], asDouble: total }],
      })),
      { name: "typebound.signals.lost", points: [{ attributes: [], asInt: String(lost) }] },
    ]
    const times = { startTimeUnixNano: started, timeUnixNano: now }
    await Promise.all([
      sentSpans.length &&
        post("traces", { resourceSpans: [{ ...about, scopeSpans: [{ scope, spans: sentSpans.map(spanJson) }] }] }),
      sentEvents.length &&
        post("logs", {
          resourceLogs: [{ ...about, scopeLogs: [{ scope, logRecords: sentEvents.map(eventJson) }] }],
        }),
      post("metrics", {
        resourceMetrics: [
          {
            ...about,
            scopeMetrics: [
              {
                scope,
                metrics: [
                  {
                    name: "typebound.attempts",
                    unit: "ms",
                    histogram: {
                      aggregationTemporality: 2,
                      dataPoints: attempts.map((one) => ({ ...times, ...measureJson(one) })),
                    },
                  },
                  ...sums.map(({ name, points }) => ({
                    name,
                    sum: {
                      aggregationTemporality: 2,
                      isMonotonic: true,
                      dataPoints: points.map((point) => ({ ...times, ...point })),
                    },
                  })),
                ],
              },
            ],
          },
        ],
      }),
    ])
  }

  async function post(signal: string, body: object) {
    const response = await send(`${url.replace(/\/$/, "")}/v1/${signal}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    })
    if (!response.ok) throw new CollectorRefused(signal, response.status)
  }

  return {
    flush,
    span: (span) => keep(spans, span),
    event(event) {
      counts.event?.(event)
      keep(events, event)
    },
  }
}

export class CollectorRefused extends Error {
  override readonly name = "CollectorRefused"
  constructor(signal: string, status: number) {
    super(`The collector refused ${signal} with ${status}`)
  }
}

const spanKinds = { internal: 1, server: 2, client: 3 }

function spanJson({ trace, span, parent, name, kind, at, ms, status, outcome, bug }: Span) {
  return {
    traceId: trace,
    spanId: span,
    ...(parent && { parentSpanId: parent }),
    name,
    kind: spanKinds[kind],
    startTimeUnixNano: nano(at),
    endTimeUnixNano: nano(at + ms),
    attributes: attributes({
      "typebound.outcome": outcome,
      ...(bug && { "exception.type": bug.type, "code.location": bug.where }),
    }),
    status: { code: status === "ok" ? 1 : 2 },
  }
}

function eventJson(event: WideEvent) {
  const { at, ms, trace, span, name, group, logged, ...rest } = event
  const bug = group === "bug"
  return {
    timeUnixNano: nano(at + ms),
    observedTimeUnixNano: nano(at + ms),
    severityNumber: bug ? 17 : 9,
    severityText: bug ? "ERROR" : "INFO",
    eventName: name,
    body: { stringValue: `${name} ${event.outcome}` },
    traceId: trace,
    spanId: span,
    attributes: attributes(
      {
        name,
        ms,
        group,
        ...rest,
        ...Object.fromEntries(Object.entries(logged).map(([key, value]) => [`logged.${key}`, value])),
      },
      "typebound.",
    ),
  }
}

function measureJson({ name, kind, outcome, group, count, ms, buckets }: Measure) {
  return {
    attributes: attributes({ name, kind, outcome, group }, "typebound."),
    count: String(count),
    sum: ms,
    bucketCounts: buckets.map(String),
    explicitBounds: limits,
  }
}

function attributes(values: Readonly<Record<string, unknown>>, prefix = "") {
  return Object.entries(values)
    .filter(([, value]) => value !== null && value !== undefined)
    .map(([key, value]) => ({ key: prefix + key, value: valueJson(value) }))
}

function valueJson(value: unknown): object {
  if (typeof value === "string") return { stringValue: value }
  if (typeof value === "boolean") return { boolValue: value }
  if (typeof value === "number")
    return Number.isSafeInteger(value) ? { intValue: String(value) } : { doubleValue: value }
  if (Array.isArray(value)) return { arrayValue: { values: value.map(valueJson) } }
  return { stringValue: JSON.stringify(value) }
}

/** Nanoseconds don't fit in a number, so they travel as text. */
function nano(ms: number): string {
  return String(BigInt(Math.round(ms * 1000)) * 1000n)
}
