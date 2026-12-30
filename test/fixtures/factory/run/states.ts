import { machine } from "typebound"

export const states = machine({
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
