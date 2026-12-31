import noBareError from "./rules/no-bare-error.mjs"
import useResult from "./rules/use-result.mjs"

export default {
  meta: { name: "typebound" },
  rules: { "no-bare-error": noBareError, "use-result": useResult },
}
