# Acceptance fixes

This release fixes ambiguous corridor endpoints, saved-candidate scheduling, planning recovery, and the production map.

- Geographic relationships cannot establish a bare endpoint identity. Ambiguous localities require confirmation before routing or place discovery. Explicit administrative qualifiers, selected stations and cross-prefecture routes remain supported.
- Named saved candidates and explicit time windows produce deterministic insertion previews, including Chinese “排在”. “Today” refers to the selected itinerary day. Preview does not persist; Apply is the canonical write boundary.
- ISO dates are separated from clock ranges. Structured model repair preserves the requested date/daypart, rejects invented targets, and uses the same strict runtime validation as the initial interpretation. A conflict-free fixed day may return an empty proposal.
- Complete bounded place searches preserve explicit geography without unnecessary model calls. Provider failures and model failures remain distinguishable and retryable; results are never silently replaced with mock places.
- MapLibre workers are explicitly bundled with Vite and selected with `setWorkerUrl`. A separate absolute frame and a full-size inner mount prevent MapLibre CSS from collapsing the map container. Existing resize, selection, markers and gesture handling remain in place.
- Places missing coordinates are counted visibly; no automatic geocoding or date-filter change is introduced.

## Maintained checks

```sh
npm ci
npm test
npm run check
node node_modules/astro/astro.js build --outDir .tripflow-build/release
```

Use an isolated environment with no real `.env` or database for validation. `.tripflow-build/` is ignored by Git and type checking. The maintained API integration tests explicitly inject in-memory SQLite and synthetic provider responses. They cover geography, model failures, scheduling previews, Apply, fixed items, and strict invalid-intent rejection. Live-provider diagnostics and generated acceptance logs are not part of this release.

## Data compatibility

No migration or schema change is included. The migration tree and schema are identical to `d0dd57996139696e14b08cb83ffb4156ed7d46b8` and main base `1fb4baddbeb462df056859c65361e1a3759fd85d`. Confirm the deployed database already has the migrations required by that version; Git equality does not verify a running database. Do not run `db:setup` or seed against existing data.

Prepare and validate a new code/build slot, back up SQLite through its backup API (including WAL state), and cut over only after writes have stopped. Preserve the original code, launch command, environment and backup. With the unchanged schema, normal rollback changes the code/entry point while retaining the current database. Restoring an older backup can discard writes and requires a separate decision. Deployment and rollback must use the operator's existing approved launcher and settings; no system-service or network reconfiguration is required by this change.
