// Run the packed library in a Durable Object, on the same runtime Cloudflare uses, in a clean project.
import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import pkg from "../package.json" with { type: "json" }

const root = resolve(import.meta.dirname, "..")
const folder = mkdtempSync(join(tmpdir(), "typebound-cloudflare-"))
const options = { cwd: folder, stdio: "inherit", timeout: 180_000 }

try {
  cpSync(join(root, "test/cloudflare"), folder, { recursive: true })
  for (const file of ["plan.ts", "suite.ts"]) cpSync(join(root, "test/proof", file), join(folder, file))
  cpSync(join(root, "examples/workflow"), join(folder, "factory"), { recursive: true })
  const packing = ["pack", "--ignore-scripts", "--json", "--pack-destination", folder]
  const [packed] = JSON.parse(execFileSync("npm", packing, { cwd: root, encoding: "utf8" }))
  const project = {
    name: "proof",
    type: "module",
    private: true,
    dependencies: { typebound: `file:${packed.filename}` },
    devDependencies: {
      "@cloudflare/workers-types": "4.20260702.1",
      esbuild: "0.28.2",
      miniflare: "4.20260730.0",
      typescript: pkg.devDependencies.typescript,
    },
  }
  writeFileSync(join(folder, "package.json"), JSON.stringify(project))
  execFileSync("npm", ["install", "--no-audit", "--no-fund", "--ignore-scripts"], options)
  execFileSync(process.execPath, ["node_modules/typescript/bin/tsc", "-p", "."], options)
  await prove()
  console.log(`${packed.filename} passed on Cloudflare's runtime.`)
} finally {
  rmSync(folder, { recursive: true, force: true })
}

async function prove() {
  const load = (name) => import(pathToFileURL(createRequire(join(folder, "x.js")).resolve(name)).href)
  const [{ build }, { Miniflare }] = [await load("esbuild"), await load("miniflare")]
  const script = join(folder, "worker.mjs")
  // Nothing from Node is allowed in, so this also shows that the library doesn't need any.
  await build({
    entryPoints: [join(folder, "worker.ts")],
    outfile: script,
    bundle: true,
    format: "esm",
    external: ["cloudflare:workers"],
    logLevel: "error",
  })
  const boot = () =>
    new Miniflare({
      modules: true,
      modulesRoot: folder,
      scriptPath: script,
      compatibilityDate: "2026-01-01",
      durableObjects: { FACTORY: { className: "Factory", useSQLite: true } },
      durableObjectsPersist: join(folder, "state"),
    })

  let runtime = boot()
  const url = "http://factory.test"
  const outside = {
    url,
    fetch: (input, init) => runtime.dispatchFetch(input, init),
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
  }
  const read = async (path) => (await runtime.dispatchFetch(url + path)).json()
  try {
    const { exercise } = await import(pathToFileURL(join(folder, "suite.ts")).href)
    for (const what of await exercise(outside)) console.log(`✔ ${what}`)
    assert.deepEqual(await read("/undo"), ["Error: stop", null])
    console.log("✔ a save that breaks leaves nothing behind")
    assert.deepEqual(await read("/neighbour"), { said: 20, kept: 20, notes: 0 })
    console.log("✔ something else in the object can fail without losing what was saved")
    await restarts(outside, read, async () => {
      await runtime.dispose()
      runtime = boot()
    })
  } finally {
    await runtime.dispose()
  }
}

/** Stop the runtime while something is waiting. Nobody asks for anything afterwards: the alarm has to do it. */
async function restarts({ url, fetch, sleep }, read, restart) {
  const { connect } = await import(
    pathToFileURL(join(folder, "node_modules/typebound/dist/modules/reach/client.js")).href
  )
  const as = (key) => connect({ url, key, fetch: (input, init) => fetch(String(input), init) })
  const { id: task } = await as("ada").task.plan({ title: "Survive", budget: 500 })
  await as("ada").run.open({ task, worker: "quiet", cost: 1 })
  await sleep(1_000)
  assert.ok((await read("/alarm")) > Date.now(), "an alarm should be set for the next look")
  await restart()
  await sleep(6_000)
  const { found } = await as("quiet").run.mine()
  assert.ok(found.some((run) => run.task === task && run.sandbox === "found"))
  console.log("✔ what was waiting is done after a restart")
}
