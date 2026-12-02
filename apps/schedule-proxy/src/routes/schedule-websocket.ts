import { context, SpanStatusCode } from "@opentelemetry/api";
import type { FastifyInstance } from "fastify";
import { type RawData, WebSocket } from "ws";

import {
  customizeSchedule,
  InvalidRouteStopPairError,
  parseRouteStopPairs,
  type RouteStopPair,
  type ScheduleOptions,
  type Trip,
  toUpstreamRouteStopPairs,
} from "~/schedule/route-stop-pairs";
import { startWebSocketSession, tracer } from "~/telemetry";
import { upstreamHeaders } from "~/upstream/headers";

const UPSTREAM_MAX_LIMIT = 20;

// Upstream (NestJS) frames every message as { event, data }
interface Message {
  event?: unknown;
  data?: unknown;
}

interface Subscription extends ScheduleOptions {
  pairs: RouteStopPair[];
}

function parseMessage(raw: RawData): Message | null {
  try {
    const message: unknown = JSON.parse(raw.toString());
    return typeof message === "object" && message !== null ? message : null;
  } catch {
    return null;
  }
}

function isValidLimit(limit: unknown): limit is number {
  return (
    Number.isInteger(limit) &&
    (limit as number) >= 1 &&
    (limit as number) <= UPSTREAM_MAX_LIMIT
  );
}

// Codes that can't be sent in a close frame: 1004 is reserved, and 1005 and
// 1006 only ever describe how a connection ended
const UNSENDABLE_CLOSE_CODES = new Set([1004, 1005, 1006]);

function closeCodeToForward(code: number): number | undefined {
  const sendable =
    (code >= 1000 && code <= 1014 && !UNSENDABLE_CLOSE_CODES.has(code)) ||
    (code >= 3000 && code <= 4999);
  return sendable ? code : undefined;
}

export default function (fastify: FastifyInstance, apiWsUrl: string) {
  // @fastify/otel would open a root span for the upgrade that ends at once,
  // so the session span below stands in for it
  const options = { websocket: true, config: { otel: false } } as const;

  fastify.get("/", options, (device, request) => {
    const session = startWebSocketSession(request.headers, "/");

    // Opened in the session's context, so the handshake is its client span and
    // carries traceparent on to upstream
    const api = context.with(
      session.context,
      () =>
        new WebSocket(apiWsUrl, {
          headers: upstreamHeaders(request.headers),
        }),
    );

    let subscription: Subscription | null = null;
    let customizedSchedules = 0;
    const pending: string[] = [];

    const sendToApi = (out: string) => {
      if (api.readyState === WebSocket.OPEN) {
        api.send(out);
      } else {
        pending.push(out);
      }
    };

    device.on("message", (raw, isBinary) => {
      const message = isBinary ? null : parseMessage(raw);

      if (message?.event !== "schedule:subscribe") {
        sendToApi(raw.toString());
        return;
      }

      const data = (message.data ?? {}) as Record<string, unknown>;
      if (typeof data.routeStopPairs !== "string") {
        // Let upstream reject it
        sendToApi(raw.toString());
        return;
      }

      const span = tracer.startSpan("schedule:subscribe", {}, session.context);

      let pairs: RouteStopPair[];
      try {
        pairs = parseRouteStopPairs(data.routeStopPairs);
      } catch (error) {
        if (error instanceof InvalidRouteStopPairError) {
          span.setStatus({
            code: SpanStatusCode.ERROR,
            message: error.message,
          });
          span.end();
          // Upstream's reply to a bad request, which leaves the connection open
          device.send(
            JSON.stringify({ kind: "invalidInput", error: error.message }),
          );
          return;
        }
        span.end();
        throw error;
      }

      // An invalid limit goes up as it is, so upstream rejects it
      const limit = isValidLimit(data.limit) ? data.limit : null;
      if (limit !== null) {
        subscription = {
          pairs,
          limit,
          sortBy:
            data.sortByDeparture === true ? "departureTime" : "arrivalTime",
        };
        session.span.setAttribute("schedule.route_stop_pairs", pairs.length);
      }
      span.setAttribute("schedule.route_stop_pairs", pairs.length);
      span.end();

      sendToApi(
        JSON.stringify({
          ...message,
          data: {
            ...data,
            routeStopPairs: toUpstreamRouteStopPairs(pairs),
            limit: limit === null ? data.limit : UPSTREAM_MAX_LIMIT,
          },
        }),
      );
    });

    api.on("open", () => {
      for (const out of pending.splice(0)) {
        api.send(out);
      }
    });

    api.on("message", (raw, isBinary) => {
      const message = isBinary ? null : parseMessage(raw);
      const data = message?.data as { trips?: unknown } | undefined;

      if (
        message?.event !== "schedule" ||
        subscription === null ||
        !Array.isArray(data?.trips)
      ) {
        device.send(raw, { binary: isBinary });
        return;
      }

      customizedSchedules += 1;
      device.send(
        JSON.stringify({
          ...message,
          data: {
            ...data,
            trips: customizeSchedule(
              data.trips as Trip[],
              subscription.pairs,
              subscription,
            ),
          },
        }),
      );
    });

    device.on("close", (code, reason) => {
      // One attribute rather than a span per pushed schedule, which would pile
      // up in memory on a session span that lasts for hours
      session.span.setAttribute(
        "schedule.customized_schedules",
        customizedSchedules,
      );
      session.end(code);
      api.close(closeCodeToForward(code), reason);
    });

    api.on("close", (code, reason) => {
      device.close(closeCodeToForward(code), reason);
    });

    device.on("error", (error) => {
      request.log.warn({ err: error }, "Device WebSocket error");
      session.fail(error);
      api.terminate();
    });

    api.on("error", (error) => {
      request.log.error({ err: error }, "Upstream WebSocket error");
      session.fail(error);
      device.close(1011);
    });
  });
}
