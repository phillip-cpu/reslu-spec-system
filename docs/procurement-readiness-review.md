# Selected-item purchasing release

An administrator opens Purchasing authorisation in the project's procurement view, confirms the job purpose and purchasing scope, then selects a client-approved item and quantity. Saving scope alone releases zero items. Release permits reminders. Ordering, receipt, installation and invoice handling remain separate actions.

| Project scope | Milestones shown for review |
| --- | --- |
| Construction in progress | Trade booking → required on site → installation → site sign-off |
| Commissioned design | Brief → selection deadline → client approval → design handover |
| Import job in progress | Purchase release → production → shipment → arrival → clearance → final delivery |
| Cash-flow forecast | Forecast cash movement |
| Quote, hold or unclassified | No operational reminder |

The migration starts empty. It does not classify existing jobs or infer authority from design or construction stage. The per-project scope and per-item decision are recorded with the signed-in administrator and time. Changing scope ends earlier releases. Changing the saved item revision requires another explicit review, including after an administrative item edit. Later package additions require independent selection.

A deadline needs a same-project item-to-work link, a dated milestone and a known lead time. A missing date stays blank. Rescheduling that milestone moves the planned deadline. Order, receipt and installed evidence suppress buying reminders even if a historical date is blank. Existing system ordering alerts are checked against current eligibility before display or morning notification. Finance retains its independent forecasting path.

Before any authorised rollout, apply the isolated schema migration before activating the application build. A clean installation has zero purchasing reminders until staff authorise specific items. The integration uses existing administrator roles. It introduces no backfill, outgoing supplier orders, invoice completion or automatic template population.

The local database fixture runs in ephemeral PGlite with `node scripts/test-procurement-release.mjs <path-to-pglite-module>`. It exercises the migration with synthetic records, admin and non-admin sessions, repeated release, withdrawal, item revision and scope changes.
