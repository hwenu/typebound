import type { Work } from "typebound"
import { createHash } from "node:crypto"
import type { submit as plan } from "../operations/submit.ts"

export const submit: Work<typeof plan> = ({ input }) => ({
  fingerprint: createHash("sha256").update(JSON.stringify(input.files)).digest("hex"),
})
