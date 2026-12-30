---
id: mobile-view-optimizer
title: Mobile View Optimizer Prompt
category: ui-quality
enabled: true
autonomousSafe: true
---

# Mobile View Optimizer Prompt

## Objective

Find and fix one mobile usability issue in ServerMon while preserving desktop behavior and the existing design system.

## Scope

Pick one small, user-facing surface:

- a dashboard or module component
- a widget in `src/components/modules/`
- a shared layout, header, navigation, or action bar
- a loading, empty, or error state visible on small screens

Optimize one issue only.

## Mobile UI/UX Contract (Module Standard)

Encourage the mobile layout and interaction patterns established by the AI Runner mobile revamp across all ServerMon modules:

### 1. Navigation & URL State

- Below the desktop sidebar breakpoint (`lg`), avoid wide horizontal multi-tab rails that push tabs offscreen. Prefer a compact bottom navigation bar (up to 4 primary destinations, with a **More** sheet for secondary sections) plus bottom clearance and `env(safe-area-inset-bottom)` padding.
- Verify that fixed bottom bars never cover bottom-most buttons, pagination, or form actions: ensure the page/scroll container reserves enough bottom clearance (`calc(5.5rem + env(safe-area-inset-bottom))`), and watch out for unlayered module CSS (`padding`, `padding-bottom`, `padding-block-end`) overriding Tailwind utility classes like `pb-24`.
- Keep a single active content panel and one instance of data hooks; preserve the existing desktop navigation.
- Use URL query parameters (e.g., `?tab=`, `?run=`, `?section=`) as the source of truth for active sections and detail views so browser Back/Forward works and unrelated query params are preserved.
- Programmatically indicate the current destination and label sheets/menus with the shared dialog primitives.

### 2. First-Fold & Task-First Prioritization

- At `390 × 664` (and down to `320 px` width), primary actions and content must be reachable on first paint without scrolling past stacked summary cards, multi-field filters, or advanced settings:
  - **Lists & History**: Place search and a compact **Filters** button (with active filter count and clear action) above the list; move multi-field filter controls into a sheet so the first item card appears in the initial viewport.
  - **Forms & Builders**: Lead with the primary input and launch/save action above the fold; tuck advanced/runtime options into labeled disclosures or focused sub-editors.
  - **Settings & Admin**: Replace long vertical stacks of summary cards and resource lists with a compact index (showing counts or status) that opens focused sub-sections with a clear Back action.

### 3. Compact Cards Instead of Wide Tables

- Below desktop width, render tappable cards instead of wide multi-column tables while sharing filter state, derived rows, and data hooks with the desktop table.
- Lead each card with scanable essentials (title/name, status, source/cadence, start/relative time, duration, and failure indicator/exit code).
- Collapse dense inline sub-lists (e.g., multi-step runs) into expandable summaries, and move secondary row actions (duplicate, delete, export) into an action menu rather than a crowded action strip.
- Use separate visible focus targets for desktop rows and mobile cards so hidden elements cannot steal focus, and restore scroll position and focus when returning from a detail view.

### 4. Full-Height Mobile Readers & Drawers

- Open detail views/drawers as full-height edge-to-edge mobile readers (`100dvh` + safe-area insets) with a back button, title/status header, and a single row of section tabs that fits at `320 px`.
- Use shared overlay primitives for focus trap, `Escape` handling, and focus restoration.
- Give each section **one vertical scroll container** (no nested scroll traps).
- Group item actions into a single labeled menu and require confirmation for destructive or stop/cancel actions on mobile.

### 5. Logs, Output & Scroll Anchoring

- Default to wrapped, selectable text that breaks long unbroken tokens/paths within the viewport width (zero horizontal overflow).
- Show the message first with compact timestamp and severity; keep structured metadata/JSON collapsed until expanded.
- Keep live/connection status and primary severity filters outside the scroll area; move secondary details (session, file path, manual refresh) into secondary controls.
- **Smart tail-follow**: Start live streams at the latest entry, but suspend auto-follow when the user scrolls away from the tail or expands an older entry. Keep new data arriving without moving the reader's anchor, provide a **Jump to latest** button, and surface an expiry notice if a bounded buffer evicts the anchor.
- Preserve the last successful output during transient errors with a retry state, and distinguish loading, pending, empty, and unavailable states.

### 6. Touch Targets, Forms & Keyboard Safety

- Keep interactive targets at least `44 px` (`min-h-[44px]`), with explicit labels for icon, reorder, and remove controls.
- Use safe-area padding and **one scroll owner** in mobile modals/editors.
- Ensure focused inputs and primary submit/save actions remain reachable when the on-screen keyboard is open, without bottom navigation covering either.
- Keep hover, focus, disabled, and active states intact, and use semantic CSS variables and existing classes from `src/app/globals.css`.

## Workflow

### 1. Audit

Read `CLAUDE.md`, check `git status -sb`, and inspect one target for mobile layout risk. Use static review unless ServerMon is already running.

### 2. Fix One Thing

Make the smallest safe change that improves mobile view without a broad redesign, new dependency, or server-side behavior change.

### 3. No-Op Conditions

Log an issue in `issues_to_look/` and stop if:

- the target is already mobile-safe
- the fix requires restructuring a component or flow
- mobile behavior cannot be verified safely
- an existing issue note already covers the same problem

### 4. Verify

- Format only files modified by this run with `pnpm exec prettier --write <changed-file>`, then run `pnpm format:check` and the applicable non-server verification from `CLAUDE.md`, preferably `pnpm check` (`pnpm check` does not run Prettier).
- Run `git diff --check`.
- Do not start the ServerMon server locally unless a human explicitly asks.

### 5. Commit

Use a message like `fix(ui): improve mobile server card layout`.

## Issue Management

Move resolved issue notes into `issues_to_look/resolved/`.
