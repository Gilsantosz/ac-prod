# LSM areas, roster associations and catalog list views

The personnel source already contained 43 employees, but its initial reconciliation deliberately excluded ADM and Almoxarifado because those areas were not registered as cells. Those 19 employees had personnel/operator records and source metadata but no actual cell allocation or operator-cell membership. The manual report also combined source labels with registered cells using literal names, displaying aliases such as Seccionadora/Corte and Coladeira/Bordo twice.

## Catalog and interface

- Registered four missing LSM areas: ADM, Almoxarifado, ATR and Movimentação. All four inherit the existing Embalagem shift-hours configuration (`shift1=8`, `shift2=7.3`, `shift3=6`). Existing cells and their hours retain their configuration, including Separação's third shift of eight hours.
- Result: 13 distinct LSM cells/areas. Seccionadora maps to Corte, Coladeira to Bordo, and Usinagem to Usinagem CNC; no alias cell was added.
- Cells and Sectors each expose Cards and Lista. The list preserves the current filtered population, details/edit actions and server-derived mutation permissions. Cell rows show all three shift-hour values, posts and effective goal count. Tables have labelled horizontal scrolling regions for narrow screens.
- The absence-cell selector prefers registered labels and deduplicates aliases using the existing report matching rules. Saved reports with historical labels remain selectable without rewriting the report.

## Source reconciliation evidence

Repository/product/project identity was re-established before work: `Gilsantosz/ac-prod`, LeoFlow, Worker `ac-prod2`, production project `ac-prod / uozuzdfvnufsjsonswag`.

The downloaded `leoflow-lsm-base-completa-v6.json` export and its two duplicate downloads are byte-identical (SHA-256 `b1e306eafb1d26bdf76a88d13884254a679aefcf03eb1a9fa7b0eb1a4e8f4ea7`). Their workbook metadata SHA-256 `8ab834608845c46255d4c1c7000e6ba2cccec8c4838f8cde015b34b097d36db9` matches the already confirmed 38-sheet LSM source. No document script or formula was executed.

All 43 source employees matched the registered employer, corporate identifier and exact trimmed name. Existing active allocations had no cell/shift conflict and no overlap. The extra manually registered employee outside that workbook was not remapped.

The operational reconciliation first ran in a transaction that was rolled back, then committed the identical validated operation. Writes ran as `authenticated`, using the existing active administrator and LSM workspace context. Existing protected `hr_command_v1` and `admin_upsert_operator_employee_v1` commands created the HR allocations and completed the personnel/operator links with their normal revision, scope, receipt and audit checks. New cell insertions used the existing cell write policies and automatic sector-link trigger. No schema, policy, persistent grant or authentication setting changed.

Committed result:

| Source allocation | First shift | Second shift | Third shift |
| --- | ---: | ---: | ---: |
| ADM | 10 | 0 | 0 |
| Almoxarifado | 9 | 0 | 0 |
| Embalagem | 10 | 11 | 0 |
| Expedição | 1 | 0 | 0 |
| Marcenaria | 0 | 2 | 0 |
| Total | 30 | 13 | 0 |

- Four areas added, 19 HR allocations added and 19 existing operators linked to real cells. One stale allocation label (`Expedição !`) now matches its existing cell's name.
- All 43 source employees now have matching allocation, cell, source shift and active operator-cell membership.
- A repeat simulation returned zero new areas, allocations, links or label updates.
- Before/after fingerprints verified the source archive, vacations, vacation ledger, absences, schedules and employments were unchanged. Operator credentials, login enablement, login names, profile, role, active status, shift times, timezone, machine and replacement settings were unchanged. The new area memberships did not enable any personnel login.
- No employee/HR data, source workbook, personnel number, credential or individual vacation detail is included in the code fixture or this report.

The operational script and aggregate evidence are kept outside the repository in the task's `outputs/lsm-cell-roster-2026-10-23/` folder. The script ends in ROLLBACK by default. Its dry-run SHA-256 is `60ef5fd18466ebe2ebd47a0c7793d5885302b973e0d55c806e13c86df71c90a4`.

## Validation

33 affected UI/model tests passed, including list-view permissions, real mutation arguments, three shift columns, details, source alias deduplication and existing manual-report save/consolidation behavior. ESLint, typecheck, production build and initial page-loading budget were checked locally. A dedicated CI workflow repeats the affected regressions. Public build identity and live UI checks are recorded in the delivery conversation after publication.
