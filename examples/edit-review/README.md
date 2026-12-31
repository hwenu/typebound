# Review one proposed edit

Run `bun run example` from the Typebound checkout. Read [the rules](review.ts) first, then [the three callers](main.ts).

AG Lab lets an agent preview a unique replacement in an editable UI file. The owner decides. The project checks the file version again before applying the edit.

This example keeps the source text in Typebound's memory store. The workspace loads the file and reports changes. The agent proposes a replacement. Only the owner may approve or decline. Approval compares the latest stored source with the preview and updates the text in the same transaction.

| Decision | Observable result |
| --- | --- |
| Approve unchanged source | The button now says Send message. |
| Decline | The source stays unchanged. |
| Approve after the workspace changes Send to Post | StalePreview preserves Post. |

The example never writes to disk. A filesystem adapter still needs AG Lab's file allowlist, path checks and version check at write time. A snapshot in memory alone cannot protect a file from a concurrent writer.
