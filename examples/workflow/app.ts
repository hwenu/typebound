import {
  app,
  create,
  error,
  event,
  fixed,
  hours,
  id,
  integer,
  list,
  logged,
  machine,
  minutes,
  on,
  onEach,
  operation,
  optional,
  outside,
  person,
  read,
  record,
  role,
  system,
  text,
  thing,
  time,
  type Asking,
} from "typebound"

/** A software factory: people plan tasks, agents build them, other agents check the work. */
function defineFactory() {
  return app({
    name: "factory",
    things: { task, run, question },
    when: [
      on(RunOpened, task.spend),
      on(RunApproved, task.finish),
      on(QuestionAsked, run.pause),
      on(QuestionAnswered, run.resume),
      onEach(TaskCancelled, run.stop),
    ],
  })
}

/** Decides what gets built and what it may cost. A person. */
export const manager = role("manager")
/** Does the work, one run at a time. */
export const worker = role("worker", { agent: true })
/** Checks work it didn't write. */
export const reviewer = role("reviewer", { agent: true })

// Plan a task and charge each run against its budget

export const Task = record("task", {
  title: text,
  /** The most this task may cost, in cents. */
  budget: logged(integer),
  spent: logged(integer),
  finishedAt: optional(time),
})

export const taskStates = machine({
  new: { plan: "open" },
  open: { spend: "open", finish: "done", cancel: "cancelled" },
  done: {},
  cancelled: {},
})
export const TaskPlanned = event("TaskPlanned", Task)
export const TaskCharged = event("TaskCharged", Task)
export const TaskFinished = event("TaskFinished", Task)
export const TaskCancelled = event("TaskCancelled", Task)

export const BudgetSpent = error("BudgetSpent", { budget: integer, spent: integer })

type Spending = Asking<typeof Task, { readonly cost: number }>

export const overBudget = ({ task, input }: Spending) =>
  task.spent + input.cost > task.budget && { budget: task.budget, spent: task.spent }

export const plan = create(Task, {
  does: "Add something to build, with the most it may cost.",
  who: manager,
  input: { title: text, budget: integer },
  sets: { title: "input", budget: "input", spent: fixed(0) },
  emits: TaskPlanned,
})

export const spend = operation(Task, {
  does: "Set money aside for a run.",
  who: system,
  input: { cost: integer },
  refuse: [BudgetSpent.when(overBudget)],
  sets: { spent: "work" },
  emits: TaskCharged,
})

export const finish = operation(Task, {
  does: "Close the task.",
  who: system,
  sets: { finishedAt: "now" },
  emits: TaskFinished,
})

export const cancel = operation(Task, {
  does: "Stop building this. Every run still going is stopped too.",
  who: manager,
  emits: TaskCancelled,
})

export const show = read(Task, { does: "Look at one task.", who: manager, shows: ["title", "budget", "spent"] })

export const task = thing(Task, {
  states: taskStates,
  operations: { plan, spend, finish, cancel },
  reads: { show },
})

// Launch a sandbox, submit work and review it

export const Run = record("run", {
  task: id("task"),
  worker: person,
  cost: logged(integer),
  sandbox: optional(text),
  files: optional(list(text)),
  reviewer: optional(person),
  /** Why it stopped, if it did. */
  why: optional(text),
})

export const runStates = machine({
  new: { open: "starting" },
  starting: { begin: "working", fail: "failed", lose: "lost", stop: "stopped" },
  working: { submit: "checking", pause: "waiting", giveUp: "failed", stop: "stopped" },
  waiting: { resume: "working", stop: "stopped" },
  checking: { approve: "approved", reject: "working", stop: "stopped" },
  approved: {},
  failed: {},
  /** The sandbox never answered. It may still be running, so somebody has to look. */
  lost: { begin: "working", fail: "failed" },
  stopped: {},
})
export const RunOpened = event("RunOpened", Run, ["task", "cost"])
export const RunBegan = event("RunBegan", Run)
export const RunSubmitted = event("RunSubmitted", Run)
export const RunPaused = event("RunPaused", Run)
export const RunResumed = event("RunResumed", Run)
export const RunApproved = event("RunApproved", Run, ["task"])
export const RunRejected = event("RunRejected", Run)
export const RunFailed = event("RunFailed", Run)
export const RunLost = event("RunLost", Run)
export const RunStopped = event("RunStopped", Run)

export const WroteIt = error("WroteIt", { worker: person })

export const NoFiles = error("NoFiles")

type Handing = Asking<typeof Run, { readonly files: readonly string[] }>

export const reviewerWroteIt = ({ run, actor }: Asking<typeof Run>) =>
  run.worker === actor.id && { worker: run.worker }
export const nothingToCheck = ({ input }: Handing) => input.files.length === 0 && {}

export const open = create(Run, {
  does: "Give a task to a worker, with the money this try may use.",
  who: manager,
  input: { task: id("task"), worker: person, cost: integer },
  sets: { task: "input", worker: "input", cost: "input" },
  emits: RunOpened,
})

export const begin = operation(Run, {
  does: "The sandbox is up.",
  who: system,
  input: { sandbox: text },
  sets: { sandbox: "input" },
  emits: RunBegan,
})

export const fail = operation(Run, {
  does: "The sandbox was refused.",
  who: system,
  input: { why: text },
  sets: { why: "input" },
  emits: RunFailed,
})

export const lose = operation(Run, {
  does: "The sandbox never answered. Nothing is sent twice.",
  who: system,
  emits: RunLost,
})

export const launch = outside(Run, {
  does: "Start a sandbox for the worker.",
  after: RunOpened,
  sends: ["task", "worker"],
  gives: { sandbox: logged(text) },
  within: minutes(10),
  ifUnsure: "look",
  worked: begin,
  refused: fail,
  noAnswer: lose,
})

export const submit = operation(Run, {
  does: "Hand in the finished files.",
  who: worker.namedIn("worker"),
  input: { files: list(text) },
  refuse: [NoFiles.when(nothingToCheck)],
  sets: { files: "input" },
  emits: RunSubmitted,
})

export const pause = operation(Run, {
  does: "Wait for a person to answer the worker's question.",
  who: system.namedIn("worker"),
  emits: RunPaused,
})

export const resume = operation(Run, {
  does: "Carry on, now the question is answered.",
  who: system,
  emits: RunResumed,
})

export const approve = operation(Run, {
  does: "Accept the work.",
  who: reviewer,
  refuse: [WroteIt.when(reviewerWroteIt)],
  sets: { reviewer: "actor" },
  emits: RunApproved,
})

export const reject = operation(Run, {
  does: "Send it back to be done again.",
  who: reviewer,
  emits: RunRejected,
})

export const giveUp = operation(Run, {
  does: "The worker ran out of time.",
  who: system,
  sets: { why: fixed("Ran out of time") },
  emits: RunFailed,
})

export const stop = operation(Run, {
  does: "Stop, because the task was cancelled.",
  who: system,
  emits: RunStopped,
})

export const queue = read(Run, {
  does: "The runs waiting to be checked.",
  who: reviewer,
  where: { state: "checking" },
  shows: ["task", "worker", "files"],
})

export const mine = read(Run, {
  does: "The runs that are yours to do.",
  who: worker,
  where: { state: ["working", "waiting"], worker: "actor" },
  shows: ["task", "sandbox"],
})

export const cost = read(Run, {
  does: "What a task has cost so far, and over how many tries.",
  who: manager,
  input: { task: id("task") },
  gives: { cents: integer, tries: integer },
})

export const run = thing(Run, {
  states: runStates,
  operations: { open, begin, fail, lose, submit, pause, resume, approve, reject, giveUp, stop },
  outside: { launch },
  timeouts: { working: [hours(2), giveUp] },
  reads: { queue, mine, cost },
})

// Pause a run until a manager answers

export const Question = record("question", {
  run: id("run"),
  asks: text,
  askedBy: person,
  answer: optional(text),
})

export const questionStates = machine({
  new: { ask: "open" },
  open: { reply: "answered" },
  answered: {},
})
export const QuestionAsked = event("QuestionAsked", Question, ["run"])
export const QuestionAnswered = event("QuestionAnswered", Question, ["run"])

export const ask = create(Question, {
  does: "Ask a person to decide something. The run waits until they do.",
  who: worker,
  input: { run: id("run"), asks: text },
  sets: { run: "input", asks: "input", askedBy: "actor" },
  emits: QuestionAsked,
})

export const reply = operation(Question, {
  does: "Answer the question, so the run can carry on.",
  who: manager,
  input: { answer: text },
  sets: { answer: "input" },
  emits: QuestionAnswered,
})

export const waiting = read(Question, {
  does: "The questions that need an answer.",
  who: manager,
  where: { state: "open" },
  shows: ["run", "asks", "askedBy"],
})

export const question = thing(Question, {
  states: questionStates,
  operations: { ask, reply },
  reads: { waiting },
})

export const factory = defineFactory()
