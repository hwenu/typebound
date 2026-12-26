# Run the packed Durable example

Run these commands in the Typebound checkout.

```sh
npm ci
npm run build
npm run test:proof
```

The script packs the current build, prints its integrity digest and installs that archive in a fresh project. It runs the [same assertions](app/suite.ts) against a transactional [memory store](app/memory.ts) and a local [Convex app](app/convex/proof.ts) that mounts the component as `ledger`. Both hosts use the [same print desk operations](app/desk.ts). No account is required.

The proof pauses workers during fault injection. It then runs an automatically scheduled order, stops the backend with a claimed job and 101 waiting jobs, and restarts it using the same database. A single sweep must recover every outstanding job. The printer deduplicates by job ID.

Convex normally downloads its local binary. If you already have a cache, set `TYPEBOUND_CONVEX_BINARIES` to the directory containing the `precompiled-*` folders. The script uses an isolated home directory and removes the disposable project and data on exit.

After recovery, the [contention suite](app/convex/storm.ts) submits 20 simultaneous requests for each of 20 fresh orders and 20 counted refusals. It checks the replies, stored decisions, counters and queue separately. The reported latencies measure entire batches, including transport and any database retries.
