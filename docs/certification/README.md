# Certification Documentation

An index of the certification docs: which ones are current, and where the
supporting design work lives.

## Current PRDs (next phase)

Read these in order. Together they replace the
[parent PRD](./archive/PRD-Certification-v2.md).

| PRD | Covers |
| --- | --- |
| [Admin App 4.2](../PRD-AdminApp-v4.2.md) | Product changes: MTSS runs, run history, artifacts, Assessments runs (fast follow). §2 reconciles the shipped MVP. Kept in `docs/` alongside the v4.0 and v4.1 PRDs. |
| [Automation Platform](./PRD-Automation-Platform.md) | Hosting and infrastructure: vendor environments, identity, storage, job containers. |
| [Bruno Assertion Model Generator](./PRD-Bruno-Assertion-Model-Generator.md) | The offline CLI that turns an Assessments vendor's mapping and samples into the Bruno collection Admin App runs. |

The [next-phase overview deck](./slides/next-phase/README.md) summarizes all
three.

## Archive

| Document | Status |
| --- | --- |
| [Certification Automation Platform PRD](./archive/PRD-Certification-v2.md) | Superseded by the three PRDs above. |
| [Certification Automation Platform MVP PRD](./archive/PRD-Platform-Automation-MVP.md) | Snapshot. Confluence is the official copy; Admin App 4.2 §2 records where the build differs. |

## Design and plans

Dated design docs stay in [`docs/design`](../design), following the repository
convention.

| Topic | Docs |
| --- | --- |
| Interactive run model | [design](../design/2026-09-17-interactive-run-model-design.md), [plan](../design/2026-09-17-interactive-run-model-plan.md) |
| Mapping validation report | [design](../design/2026-11-17-mapping-validation-report-design.md), [plan](../design/2026-11-17-mapping-validation-report-plan.md) |
| Expected-response generator | [design](../design/2026-11-19-expected-response-generator-design.md), [plan](../design/2026-11-19-expected-response-generator-plan.md). The generator PRD §7 contract overrides this design where they differ. |
| Vendor Certification menu (AC-652) | [design](../design/2026-11-09-ac-652-vendor-certification-menu.md) |
| E2E happy path proof of concept (AC-708) | [design](../design/2026-11-20-certification-e2e-poc-design.md) |
| Certification 2.1 and 2.2 technical briefs | [Phase 1](../design/certification-2026/phase1/README.md), [Phase 2](../design/certification-2026/phase2/README.md) |
| MTSS v5 test scenarios | [scenarios](../design/certification-2026/mtss-v5-test-scenarios.md) |

## Prototype

[`docs/prototypes/certification-prototype.html`](../prototypes/certification-prototype.html)
is a clickable prototype of the vendor and reviewer flows. Its tests and fixture
tools are in the same folder.
