// Just enough of Cloudflare to check the example in docs/running.md. test/cloudflare.mjs uses the real types.
declare module "cloudflare:workers" {
  export class DurableObject<Env> {
    constructor(ctx: DurableObject<Env>["ctx"], env: Env)
    readonly ctx: { readonly storage: import("typebound/cloudflare").Storage }
    readonly env: Env
    alarm?(): Promise<void>
    fetch?(request: Request): Promise<Response>
  }
}
type DurableObjectNamespace<_T> = {
  readonly idFromName: (name: string) => object
  readonly get: (id: object) => { readonly fetch: (request: Request) => Promise<Response> }
}
type ExportedHandler<Env> = { readonly fetch: (request: Request, env: Env) => Promise<Response> }
