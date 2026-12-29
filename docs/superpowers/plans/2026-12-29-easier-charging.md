# Easier charging implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal** Make the next charge understandable and editable without routine technical setup.

**Architecture** Keep existing data flows and add an optional vehicle-specific occurrence change inside a weekly rule. The React app and bundled Home Assistant card use the controller's actual plan.

**Tech Stack** Python, Pydantic, FastAPI, React, TypeScript, Lovelace, pytest and Node.

**Spec** [Approved direction B](../specs/2026-12-29-easier-charging-design.md)

## Global Constraints
Preserve existing data, installation limits, access controls, non-admin and guest behavior. No writes on view, no new dependencies. Finnish and English. Work locally.

## Review Focus
- Unplugged, stale, locked and simulated conditions must never promise readiness.
- An early replacement must suppress the original later departure, including after reload.
- Weekly changes must not reset a separate one-off or another vehicle.
- Search must open closed details without losing unsaved changes.
- Mixed vehicle learning flags and manual power overrides must retain meaning.

### Task 1: Dashboard
Files in lataamo/frontend/src/components include LoadpointCard.tsx, PlanPanel.tsx, ChargeOverview.tsx and related components. Consumes LiveSnapshot and ChargePlan. Keep the existing plan opening callback.
- [ ] Test primary modes, additional modes, collapsed details, current power and safe warnings in lataamo/frontend/tests/charging-timeline.mjs. Expect `assert.match(dashboard(), /More charging modes/)` to fail.
- [ ] Run `cd lataamo/frontend && node tests/charging-timeline.mjs`, simplify the overview and repeat until green. Preserve wall view and price chart.
- [ ] Commit the dashboard.

### Task 2: Routines and planning
Files in lataamo/backend/app/core include models.py and planner.py. Update frontend src/types/api.ts, App.tsx and components/modals/ChargingPlanModal.tsx. Produce optional occurrence overrides on RepeatingPlan and an initial routine tab.
- [ ] Add scheduling and modal tests. Test `assert goal.target_value == 90` after moving a weekly departure later, early suppression, another vehicle, and restored weekly behavior. Check missing SoC, presets and separate payloads.
- [ ] Run backend `.venv/bin/python -m pytest -q tests/test_scheduling.py` and frontend `npm test` before and after implementing. Keep revision checks, use local departure time and separate one-off, occurrence and weekly saves.
- [ ] Commit planner and tests.

### Task 3: Settings and vehicle optimization
Files in frontend src/components/settings, SettingsView.tsx and App.tsx. Use the existing settings draft, and open the routine tab via App.
- [ ] Extend frontend tests for settings search and learning. Assert `assert.match(html, /Automatic optimization/)` and direct lookup for maximum current. Verify failure first.
- [ ] Group index rows and link field search, fold optional sensors and equipment, add learning summaries and master toggle with per-flag editing. Run `cd lataamo/frontend && npm test` and check actual focus on mobile.
- [ ] Commit settings.

### Task 4: Home Assistant
Files include backend app/api/routes_status.py, custom_components/lataamo/select.py and frontend/lataamo-card.js inside that integration. Consume only optional plan metadata attached to the existing mode entity.
- [ ] Extend tests/ha_smoke.py, tests/lataamo-card.mjs and backend tests/test_api.py to exercise the new data and missing data. Expect `assert.match(htmlFi, /Muut lataustavat/)` to fail first.
- [ ] Match the main actions, target and explanations. Run `node tests/lataamo-card.mjs` and both HA smoke modes. Preserve service calls.
- [ ] Update Finnish and English documentation and commit.

## Verification
Run backend pytest and Ruff, frontend tests and build, release version checks, both integration smoke tests, and browser flows with simulated data. Review the diff against the design.
