import type { IncomingHttpHeaders } from "node:http";

import {
  type Context,
  context,
  propagation,
  type Span,
  SpanKind,
  SpanStatusCode,
  trace,
} from "@opentelemetry/api";

// A no-op unless the SDK in instrumentation.ts was loaded
export const tracer = trace.getTracer("@transit-tracker/schedule-proxy");

export interface WebSocketSession {
  span: Span;
  // The session span's context: the parent of the upstream handshake and of
  // the spans for each message
  context: Context;
  end(closeCode?: number): void;
  fail(error: Error): void;
}

// The http instrumentation only sees requests, not upgrades, so a WebSocket
// gets no server span of its own. This opens one that continues the trace the
// gateway sent in traceparent and lasts as long as the connection
export function startWebSocketSession(
  headers: IncomingHttpHeaders,
  route: string,
): WebSocketSession {
  const parent = propagation.extract(context.active(), headers);
  const span = tracer.startSpan(
    `WebSocket ${route}`,
    {
      kind: SpanKind.SERVER,
      attributes: {
        "http.request.method": "GET",
        "http.route": route,
        "network.protocol.name": "websocket",
      },
    },
    parent,
  );

  let ended = false;
  return {
    span,
    context: trace.setSpan(parent, span),
    end(closeCode) {
      if (ended) {
        return;
      }
      ended = true;
      if (closeCode !== undefined) {
        span.setAttribute("websocket.close_code", closeCode);
      }
      span.end();
    },
    fail(error) {
      span.recordException(error);
      span.setStatus({ code: SpanStatusCode.ERROR, message: error.message });
    },
  };
}
