# Ega kabineti: fan arxivi va o'chirish

Status: review only. This is a follow-up to the subject catalogue, not a migration or rollout approval. Do not change the pinned add-subject SQL or enable anything in production for this design.

## Ega oqimi

- Fanlar shows the catalogue and status. The server supplies allowed actions; an Owner must confirm the exact subject and action. No Teacher, Student, or Admin access in this first scope. A stale preview cannot authorize a change.
- A used subject can be archived, not physically deleted. Keep existing classes, teachers, published tests, assignments, student attempts/results, history and old display labels unchanged. Archived subjects disappear only from new selection and assignment flows. Restore is an explicit Owner action.
- A never-used subject can be permanently removed from the catalogue after a separate, clearly labelled confirmation, only once the database can prove it has no operational dependencies. If usage cannot be established, omit permanent deletion. Protect the seeded Fizika record by default. Do not cascade.
- Do not implement permanent removal by deleting or cascading the add receipt. In the pinned design the add receipt has a foreign key to the subject and a unique subject ID; new subjects already have this dependency even if unused. Choose and verify a later model that retains an immutable audit/receipt and a reserved ID, or a nonselectable retired record. Retrying the old add command must not recreate or falsely report an active subject.

## Implementation and acceptance

- Inventory all actual subject references and creation paths, including legacy string IDs (not just foreign keys): staff scope and approvals, groups, tests/versions, assignments, historical records, and aliases. Validate through the shared backend. Do not present an unused count as definitive while any path is unmapped.
- Serialize archive, restore and delete against subject creation/reuse and every operation that can add a reference. Recheck permissions, current subject/revision and dependencies in the same transaction. Unknown/timeout/stale state fails closed. Keep idempotent receipts, catalogue change history and explicit results.
- Build archive/restore first, then permanent removal after the dependency and receipt model is reviewed. Tests: used/unused/protected subjects, unauthorized and stale requests, duplicate submission, simultaneous new dependency, old-add replay after retirement, and history/read continuity. No data loss, no unrelated permission changes; rollout stays default-off until separately approved.