import { defineTool, type ToolExecutionResult } from "@earendil-works/pi-durable"
import { obj, str } from "@earendil-works/pi-schema"
import type { openProject } from "../../src/modules/project/service.ts"
import type { Patch } from "../../src/modules/board/types.ts"

export function editTool(project: ReturnType<typeof openProject>, save: (patch: Patch) => Promise<void>) {
  return defineTool({
    name: "propose_edit",
    description: "Propose one exact source replacement for human review.",
    parameters: obj({
      before: str({ minLength: 1, maxLength: 8000 }),
      after: str({ minLength: 1, maxLength: 12000 }),
    }),
    async execute({ before, after }): Promise<ToolExecutionResult> {
      await save(project.propose(before, after))
      return { output: [{ type: "text", text: "Proposal recorded." }], control: { terminate: true } }
    },
  })
}
