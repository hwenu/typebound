# factory

## What leads to what

- When **RunOpened**, do task.spend.
- When **RunApproved**, do task.finish.
- When **QuestionAsked**, do run.pause.
- When **QuestionAnswered**, do run.resume.
- When **TaskCancelled**, do run.stop for every run of that task that can.

## task

Keeps `title` (text), `budget` (a whole number, in telemetry), `spent` (a whole number, in telemetry) and `finishedAt` (a time in milliseconds, can be empty).

```mermaid
stateDiagram-v2
  [*] --> open: plan
  open --> open: spend
  open --> done: finish
  open --> cancelled: cancel
```

It ends as done or cancelled.

### task.plan

new → open. Add something to build, with the most it may cost. Only a manager. Asks for `title` (text) and `budget` (a whole number). Sets `title` from the input, `budget` from the input and `spent` to 0. Then **TaskPlanned**.

### task.spend

stays open. Set money aside for a run. Only the app itself. Set off by RunOpened. Asks for `cost` (a whole number). Says no with **BudgetSpent** (budget, spent) when `overBudget` [f75095dc]. Sets `spent` **by code**. Then **TaskCharged**.

### task.finish

open → done. Close the task. Only the app itself. Set off by RunApproved. Sets `finishedAt` to the time. Then **TaskFinished**.

### task.cancel

open → cancelled. Stop building this. Every run still going is stopped too. Only a manager. Then **TaskCancelled**, which sets off run.stop.

### task.show

Changes nothing. Look at one task. Only a manager. Shows `title`, `budget` and `spent`.

## run

Keeps `task` (the id of a task), `worker` (a person's id), `cost` (a whole number, in telemetry), `sandbox` (text, can be empty), `files` (a list, each text, can be empty), `reviewer` (a person's id, can be empty) and `why` (text, can be empty).

```mermaid
stateDiagram-v2
  [*] --> starting: open
  starting --> working: begin
  starting --> failed: fail
  starting --> lost: lose
  starting --> stopped: stop
  working --> checking: submit
  working --> waiting: pause
  working --> failed: giveUp
  working --> stopped: stop
  waiting --> working: resume
  waiting --> stopped: stop
  checking --> approved: approve
  checking --> working: reject
  checking --> stopped: stop
  lost --> working: begin
  lost --> failed: fail
```

It ends as failed, stopped or approved. After 2 hours in working: run.giveUp.

### run.open

new → starting. Give a task to a worker, with the money this try may use. Only a manager. Asks for `task` (the id of a task), `worker` (a person's id) and `cost` (a whole number). Can also be stopped by **BudgetSpent** from task.spend. Sets `task` from the input, `worker` from the input and `cost` from the input. Then **RunOpened**, which sets off task.spend.

### run.begin

starting → working, lost → working. The sandbox is up. Only the app itself. Set off by run.launch. Asks for `sandbox` (text). Sets `sandbox` from the input. Then **RunBegan**.

### run.fail

starting → failed, lost → failed. The sandbox was refused. Only the app itself. Set off by run.launch. Asks for `why` (text). Sets `why` from the input. Then **RunFailed**.

### run.lose

starting → lost. The sandbox never answered. Nothing is sent twice. Only the app itself. Set off by run.launch. Then **RunLost**.

### run.submit

working → checking. Hand in the finished files. Only the worker named in `worker`. Asks for `files` (a list, each text). Says no with **NoFiles** when `nothingToCheck` [10c94508]. Sets `files` from the input. Then **RunSubmitted**.

### run.pause

working → waiting. Wait for a person to answer the worker's question. Only the app, when the person behind it is the one in `worker`. Set off by QuestionAsked. Then **RunPaused**.

### run.resume

waiting → working. Carry on, now the question is answered. Only the app itself. Set off by QuestionAnswered. Then **RunResumed**.

### run.approve

checking → approved. Accept the work. Only a reviewer. Says no with **WroteIt** (worker) when `reviewerWroteIt` [0acedb04]. Sets `reviewer` to whoever asked. Then **RunApproved**, which sets off task.finish.

### run.reject

checking → working. Send it back to be done again. Only a reviewer. Then **RunRejected**.

### run.giveUp

working → failed. The worker ran out of time. Only the app itself. Set off by time running out in working. Sets `why` to "Ran out of time". Then **RunFailed**.

### run.stop

starting → stopped, working → stopped, waiting → stopped, checking → stopped. Stop, because the task was cancelled. Only the app itself. Set off by TaskCancelled. Then **RunStopped**.

### run.launch

Talks to the outside world. Start a sandbox for the worker. Starts after **RunOpened**. It sees only `task` and `worker`. It gives back `sandbox` (text, in telemetry). Worked: run.begin. Refused: run.fail. No answer: run.lose. After 10 minutes without an answer it looks up what happened and never sends twice. If it still can't tell after five more tries, that counts as no answer. If the run is stopped by the time it answers, the answer is saved in the history and nothing moves.

### run.queue

Changes nothing. The runs waiting to be checked. Only a reviewer. Finds every one where it is checking. Shows `task`, `worker` and `files`.

### run.mine

Changes nothing. The runs that are yours to do. Only a worker. Finds every one where it is working or waiting and `worker` is whoever asked. Shows `task` and `sandbox`.

### run.cost

Changes nothing. What a task has cost so far, and over how many tries. Only a manager. Asks for `task` (the id of a task). Gives `cents` (a whole number) and `tries` (a whole number), worked out **by code**.

## question

Keeps `run` (the id of a run), `asks` (text), `askedBy` (a person's id) and `answer` (text, can be empty).

```mermaid
stateDiagram-v2
  [*] --> open: ask
  open --> answered: reply
```

It ends as answered.

### question.ask

new → open. Ask a person to decide something. The run waits until they do. Only a worker. Asks for `run` (the id of a run) and `asks` (text). Sets `run` from the input, `asks` from the input and `askedBy` to whoever asked. Then **QuestionAsked**, which sets off run.pause.

### question.reply

open → answered. Answer the question, so the run can carry on. Only a manager. Asks for `answer` (text). Sets `answer` from the input. Then **QuestionAnswered**, which sets off run.resume.

### question.waiting

Changes nothing. The questions that need an answer. Only a manager. Finds every one where it is open. Shows `run`, `asks` and `askedBy`.

## The files behind it

A change to any of these has to be approved again, even when the words above stay the same.

<details>
<summary>39 files</summary>

- `factory.ts` [1a812a64]
- `question/events.ts` [7faac458]
- `question/operations/ask.ts` [eb670144]
- `question/operations/reply.ts` [ce7c9414]
- `question/question.ts` [b408b948]
- `question/record.ts` [4c4c15f4]
- `question/states.ts` [c2892610]
- `roles.ts` [11106bb4]
- `run/errors.ts` [d23b5e80]
- `run/events.ts` [03f1e914]
- `run/operations/approve.ts` [27b0859c]
- `run/operations/begin.ts` [74efc660]
- `run/operations/fail.ts` [727c5978]
- `run/operations/giveUp.ts` [6084e99c]
- `run/operations/lose.ts` [442f46b8]
- `run/operations/open.ts` [3a7199a8]
- `run/operations/pause.ts` [639f8cf8]
- `run/operations/reject.ts` [1cc2ec18]
- `run/operations/resume.ts` [bcc4bf88]
- `run/operations/stop.ts` [bc877010]
- `run/operations/submit.ts` [cb5331d0]
- `run/outside/launch.ts` [71bdeb0c]
- `run/reads/cost.ts` [59c2b66c]
- `run/reads/mine.ts` [40d5badc]
- `run/reads/queue.ts` [67083e80]
- `run/record.ts` [76a32b84]
- `run/rules.ts` [c11cbab0]
- `run/run.ts` [b88d5f94]
- `run/states.ts` [827d7294]
- `task/errors.ts` [18dd3388]
- `task/events.ts` [797ebfa4]
- `task/operations/cancel.ts` [53dbbe2c]
- `task/operations/finish.ts` [10bfbe0c]
- `task/operations/plan.ts` [5a9d3670]
- `task/operations/spend.ts` [db74bb84]
- `task/record.ts` [7b783a68]
- `task/rules.ts` [627c8090]
- `task/states.ts` [c56be1a4]
- `task/task.ts` [75ed551c]

</details>
