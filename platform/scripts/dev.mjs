import { createLocalRuntime } from "./local-runtime.mjs";
const runtime = await createLocalRuntime({ port: 8787, persist: true });
console.log(`Autoresearch local workspace: ${await runtime.ready}`);
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, async () => { await runtime.dispose(); process.exit(0); });
await new Promise(() => {});
