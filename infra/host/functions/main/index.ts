// Edge runtime entry (Supabase exit, Dec 2026): the gateway sends /functions/v1/brain-embed here as
// /brain-embed, already checked for the service key. Each request runs in a user worker, where
// Supabase.ai (gte-small) lives, exactly as on Supabase. brain-embed/index.ts is a copy of
// supabase/functions/brain-embed/index.ts: change both until supabase/ is retired.

const FUNCTIONS = new Set(["brain-embed"]);

Deno.serve(async (req: Request) => {
  const name = new URL(req.url).pathname.split("/")[1] ?? "";
  if (!FUNCTIONS.has(name)) {
    return new Response(JSON.stringify({ error: "not found" }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  try {
    // deno-lint-ignore no-explicit-any
    const worker = await (globalThis as any).EdgeRuntime.userWorkers.create({
      servicePath: `/home/deno/functions/${name}`,
      memoryLimitMb: 512, // gte-small plus its tokenizer; Supabase's default of 256 is too tight here
      workerTimeoutMs: 5 * 60 * 1000,
      // Unset, the runtime's own CPU cap applies: about 2 s, enough for one 2,400-character text on this
      // host (1.3 s) but not two, so brain-embed's batches of three failed with "worker exceeded its
      // resource limits" every time (measured 4 Dec 2026; 2 and 3 texts pass with these).
      cpuTimeSoftLimitMs: 10_000,
      cpuTimeHardLimitMs: 20_000,
      noModuleCache: false,
      importMapPath: null,
      envVars: [],
    });
    return await worker.fetch(req);
  } catch (err) {
    return new Response(JSON.stringify({ error: (err as Error).message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});
