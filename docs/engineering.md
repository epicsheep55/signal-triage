# Architecture and test strategy

## Boundaries

```text
Synthetic cases ────────┐
                        ├── validateTrace ──► analyze(trace, window)
Pasted or local JSON ───┘                       │
                           ┌────────────────────┴─────────────────────┐
                           ▼                                          ▼
                 Browser workspace                            Handoff serializers
               Charts and evidence                            Markdown and JSON
                                                                      ▲
                                                              Browser or CLI
```

| Module | Responsibility |
| --- | --- |
| [trace.ts](../src/trace.ts) | Validates external input, orders observations and resolves UTC timestamps |
| [scenarios.ts](../src/scenarios.ts) | Generates eight seeded demonstrations and a small editable trace |
| [engine.ts](../src/engine.ts) | Classifies the first failure, measures simultaneous peers, ranks signatures and checks recovery |
| [report.ts](../src/report.ts) | Produces portable JSON and human-readable handoffs from the analysis |
| [chart.ts](../src/chart.ts) | Converts observed buckets into responsive SVG geometry, gap-aware trend segments and client bands |
| [workbench.ts](../src/workbench.ts) | Renders the workspace, filtered evidence tables, limits and inspection dialogs |
| [ui.ts](../src/ui.ts) | Escapes dynamic template values and supplies icon primitives |
| [app.ts](../src/app.ts) | Holds current browser state and dispatches pointer, keyboard, dialog and file events |
| [report.mjs](../scripts/report.mjs) | Validates command-line arguments and handles local files |

All summary views use the same engine. Altering the time range recalculates the analysis. Filtering evidence rows only changes which raw checks are visible. This keeps an operator from accidentally changing the incident scope while inspecting one site.

## Why a bounded, client-side design?

An exercise needs reproducible evidence and simple setup. A version 1 trace has at most 2,160 observations and seven failure signatures. Input normalization sorts the observations once. For any selected range the engine scans and groups observations, computes nearest-rank percentiles by sorting eligible durations and compares controls once per observed signature. With a fixed signature set, sorting dominates at O(n log n). Storage is O(n) for rows and buckets, including explicit coverage accounting.

This design assumes synchronized clocks and a static client inventory. It treats every client as expected at every tick. Client churn, uneven sampling intervals, clock skew and continuous production streams would require a different contract. A future streaming implementation could use watermarks, bounded per-client windows and a policy for late events. It would need separate tests for late-data corrections and approximate percentiles.

## Viewer delivery

There are two entry points with the same source.

- `npm start` compiles the TypeScript modules and serves an explicit asset allowlist on the local loopback interface. The viewer never posts trace contents to that server.
- `npm run demo` generates [one portable HTML file](index.html). The build compiles a closed set of local modules, inlines the stylesheet and both logo references, and adds a content policy allowing the exact script digest. The viewer can open directly from disk. Browser restrictions on clipboard access may require copying the selected text manually.

The build normalizes line endings before hashing. `npm run demo:check` compares the tracked demo with a new in-memory build. A source edit that changes the generated output must include the updated HTML in the same change.

## Regression checks

| Risk | Test |
| --- | --- |
| Double-counted outage impact | Assert stage accounting and group totals across 96 time windows |
| False recovery | Cover gaps, repeated failures, short tails, single-tick ranges and exclusive cutoff boundaries |
| Wrong layer attribution | Exercise DHCP pressure, DNS errors, weak Wi-Fi, TCP refusal, HTTP status codes and HTTP timeouts |
| Invalid data quietly treated as success | Reject unknown clients, duplicate observations, impossible stage sequences, missing fields, invalid timestamps and oversized files |
| Divergent screen and report numbers | Validate the windowed report, handoff totals and CLI output against known fixtures |
| Broken navigation or invalid chart output | Check evidence filters, peak selection, edge coordinates, gapped intervals and rendered views for every scenario |
| Non-portable demo | Verify the embedded script digest and syntax, logo references and external asset absence |

The automated source tests use Node's built-in runner. The CI matrix builds and tests on Node 22 and 24. The tests do not contact services. Package installation is the only setup step that needs the npm registry.

## Manual acceptance checklist

1. Open the standalone file while offline. Confirm the logo, chart, client matrix and assessment are visible.
2. At a 390-pixel viewport, choose **New devices offline**, open **Evidence**, select a client and close its detail dialog. The evidence table should scroll horizontally within the card while the document stays within the viewport.
3. Tab to the chart. Use Home, End and arrow keys, then Enter. Confirm the dialog time and client breakdown match that interval. Escape closes the dialog.
4. Choose **Unconfirmed recovery**. Check that missing intervals break the P95 line and that the final status stays unconfirmed. In Evidence, choose **Missing**.
5. Paste malformed JSON. The message must point to the invalid field and preserve the current incident. Load the included example and export the trace. Reimport the exported JSON and compare the report.
6. Verify mobile and desktop downloads include only the selected window for the report, with the full input available separately.

[Trace format](trace-format.md) · [Decision model](decision-model.md) · [Back to the workbench guide](../README.md)
