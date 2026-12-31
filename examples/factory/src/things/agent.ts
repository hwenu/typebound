import { choice, create, event, id, list, machine, operation, person, read, record, text, thing } from "typebound"
import { host, manager, owner } from "./people.ts"

/** What an agent may do to the code. Everybody can say how it's going, whatever they were given here. */
export const ability = choice("read", "write", "check")

export const Agent = record("agent", {
  board: id("board"),
  manager: person,
  name: text,
  instructions: text,
  tools: list(ability),
})
export const AgentCreated = event("AgentCreated", Agent, ["board"])

export const agent = thing(Agent, {
  states: machine({ new: { define: "ready" }, ready: { retire: "retired" }, retired: {} }),
  operations: {
    define: create(Agent, {
      does: "Create an agent, with its own instructions and tools. Its id is what you assign work to.",
      who: manager,
      input: { board: id("board"), name: text, instructions: text, tools: list(ability) },
      sets: { board: "input", manager: "actor", name: "input", instructions: "input", tools: "input" },
      emits: AgentCreated,
    }),
    retire: operation(Agent, {
      does: "Stop using it.",
      who: manager.namedIn("manager"),
      emits: event("AgentRetired", Agent),
    }),
  },
  reads: {
    team: read(Agent, {
      does: "The agents you created.",
      who: manager,
      where: { state: "ready", manager: "actor" },
      shows: ["board", "name", "tools"],
    }),
    show: read(Agent, {
      does: "Look at one agent.",
      who: [owner, host],
      shows: ["board", "name", "instructions", "tools"],
    }),
  },
})
