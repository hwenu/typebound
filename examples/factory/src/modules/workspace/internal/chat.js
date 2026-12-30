import { enhance } from "./composer.js"
const $ = (selector) => document.querySelector(selector)
const input = $("textarea")
const view = $("#view")
let data,
  previous,
  sending = false
const node = (tag, text, cls) => {
  const el = document.createElement(tag)
  if (text !== undefined) el.textContent = text
  if (cls) el.className = cls
  return el
}
function button(text, click, cls) {
  const el = node("button", text, cls)
  el.onclick = click
  return el
}
function go(id = "") {
  $("aside").classList.remove("open")
  location.hash = id
  render()
}
function pick(title) {
  go()
  input.value = title
  input.dispatchEvent(new Event("input"))
  input.focus()
}
function report(error) {
  $("#error").textContent = error.message
}
async function send(action, id, brief) {
  if (sending) return
  sending = true
  $("#error").textContent = ""
  try {
    const response = await fetch("/jobs", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action, id, brief }),
    })
    const result = await response.json()
    if (!response.ok) throw new Error(result.error)
    if (action === "plan") {
      input.value = ""
      input.dispatchEvent(new Event("input"))
    }
    await refresh()
    go(result.id)
  } catch (error) {
    report(error)
  } finally {
    sending = false
  }
}
function showBoard() {
  const lanes = node("div", undefined, "lanes")
  for (const [name, states] of [
    ["Working", ["inspect", "build", "check"]],
    ["Review", ["review", "approved"]],
    ["Applied", ["done"]],
    ["Closed", ["cancelled", "outdated"]],
  ]) {
    const lane = node("div")
    const items = data.jobs.filter((job) => states.includes(job.state))
    lane.append(node("h3", name + " · " + items.length))
    for (const job of items) {
      const card = button(job.brief, () => go(job.id), "card")
      card.append(node("small", job.error ? "Blocked" : job.state + " · " + job.id.slice(0, 6)))
      lane.append(card)
    }
    lanes.append(lane)
  }
  view.append(node("h2", "Work board"), lanes)
}
function showWork(job) {
  const thread = node("div", undefined, "thread")
  const panel = node("div", undefined, "panel")
  thread.append(node("div", job.brief, "bubble"), node("h2", "Composer change"), panel)
  const steps = [
    ["Read composer.js", "Scout", job.report],
    ["Prepare patch", "Engineer", job.patch],
    ["Check source & syntax", "Verifier", job.proof],
  ]
  for (const [i, [title, agent, value]] of steps.entries()) {
    const row = node("div", undefined, "step")
    const active = ["inspect", "build", "check"][i] === job.state
    row.append(
      node("i", undefined, value !== "Pending" ? "done" : active ? "build" : ""),
      node("span", title),
      node("small", agent),
    )
    panel.append(row)
  }
  if (job.error) thread.append(node("p", job.error))
  if (job.patch !== "Pending") {
    const patch = JSON.parse(job.patch)
    thread.append(
      node("strong", "composer.js"),
      node("pre", "− " + patch.before, "before"),
      node("pre", "+ " + patch.after, "after"),
    )
  }
  if (job.proof !== "Pending") thread.append(node("p", job.proof))
  const actions = node("div", undefined, "actions")
  if (job.state === "review") {
    thread.append(
      node(
        "p",
        "Review the JavaScript above. Applying writes to this checkout and runs the code when you reload.",
      ),
    )
    actions.append(button("Apply change", () => send("approve", job.id), "primary"))
  }
  if (["inspect", "build", "check", "review"].includes(job.state))
    actions.append(button(job.state === "review" ? "Decline" : "Cancel", () => send("cancel", job.id)))
  if (job.state === "done") {
    thread.append(node("p", "Saved to composer.js. Reload the chat to try this change."))
    actions.append(
      button(
        "Reload chat",
        () => {
          history.replaceState(null, "", "/")
          location.reload()
        },
        "primary",
      ),
    )
  }
  if (job.state === "outdated")
    thread.append(node("p", "The source changed after inspection. Nothing was overwritten."))
  if (job.state === "cancelled") thread.append(node("p", "Closed without writing to disk."))
  if (["outdated", "cancelled"].includes(job.state)) actions.append(button("Start again", () => pick(job.brief)))
  thread.append(actions)
  view.append(thread)
}
function render() {
  if (!data) return
  const key = location.hash.slice(1)
  const current = data.jobs.find((j) => j.id === key)
  $("#crumb").textContent = current?.brief ?? (key === "board" ? "Work board" : "New request")
  $("#count").textContent = data.jobs.length
  $("#dock").hidden = !!current || key === "board"
  $("#model").textContent = data.model || "Local recipes"
  $("#mode").textContent = data.model
    ? "Live model · Your brief and composer source go to OpenAI"
    : "Scripted Pi model · Choose a recipe above · Changes require approval"
  $("nav").replaceChildren()
  if (!data.jobs.length) $("nav").append(node("small", "No requests yet"))
  for (const job of data.jobs) {
    const item = button("", () => go(job.id), job === current ? "active" : "")
    item.append(node("i", undefined, job.state), node("span", job.brief))
    $("nav").append(item)
  }
  view.replaceChildren()
  if (key === "board") return showBoard()
  if (current) return showWork(current)
  view.append($("#start").content.cloneNode(true))
  data.recipes.forEach((name, i) => {
    const el = button(name, () => pick(name))
    el.prepend(node("b", ["Aa", "#", "◷"][i]))
    $("#ideas").append(el)
  })
}
async function refresh() {
  const response = await fetch("/jobs")
  if (!response.ok) throw new Error("Unable to read the board.")
  const text = await response.text()
  if (previous !== text) {
    data = JSON.parse(text)
    previous = text
    render()
  }
}
$("#new").onclick = () => pick("")
$("#board").onclick = () => go("board")
$("#menu").onclick = () => $("aside").classList.toggle("open")
$("#source").onclick = async () => {
  $("dialog pre").textContent = await (await fetch("/composer.js")).text()
  $("dialog").showModal()
}
$("#close").onclick = () => $("dialog").close()
$("form").onsubmit = (e) => {
  e.preventDefault()
  if (input.value.trim()) send("plan", crypto.randomUUID(), input.value.trim())
}
input.onkeydown = (e) => {
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    $("form").requestSubmit()
  }
}
window.onhashchange = render
enhance(input, $("#hint"))
refresh().catch(report)
setInterval(() => refresh().catch(report), 1200)
