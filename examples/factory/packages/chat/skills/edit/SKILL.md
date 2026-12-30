---
name: edit
description: Extend the AG Chat composer while preserving keyboard and mobile use.
---
enhance(input, status) runs once with a textarea and a live status label. Update the label with textContent. Handle input events, including clearing the composer. Avoid changing the send handler. Keep keyboard shortcuts discoverable.
