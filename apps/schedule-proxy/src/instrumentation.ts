// Loaded with --import before the app (see the Dockerfile), so the
// instrumentations patch http, undici and fastify before anything imports them.
// The exporter, endpoint, headers and service name all come from the OTEL_*
// variables Railway sets on a traced service. OTEL_SDK_DISABLED=true turns it off
import FastifyOtelInstrumentation from "@fastify/otel";
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { NodeSDK } from "@opentelemetry/sdk-node";

const sdk = new NodeSDK({
  instrumentations: [
    // http covers the server and the upstream WebSocket handshake, undici
    // covers fetch. fs, dns and net only add a span per syscall under those
    getNodeAutoInstrumentations({
      "@opentelemetry/instrumentation-fs": { enabled: false },
      "@opentelemetry/instrumentation-dns": { enabled: false },
      "@opentelemetry/instrumentation-net": { enabled: false },
    }),
    // The auto-instrumentations no longer include Fastify; this adds the route
    // to the request span and a span per hook and handler
    new FastifyOtelInstrumentation({ registerOnInitialization: true }),
  ],
});

sdk.start();

// Flush the last spans when Railway replaces the deployment
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    void sdk.shutdown();
  });
}
