# Signal Triage

An offline workbench for diagnosing service interruptions from synthetic network observations. Open a case, compare clients at the same instant, inspect the first failing stage and decide whether recovery is supported by the evidence.

[**Open the interactive demo ↗**](https://epicsheep55.github.io/signal-triage/) · [Sample traces](examples) · [Source](src)

![Signal Triage displays the London DNS failure cluster, aligned client observations and incident assessment](docs/preview.png)

**Try it locally in one step.** Download [the standalone viewer](docs/index.html) and open the saved file in a modern browser. Everything needed to explore the eight demo cases is inside that file.

## Investigate an incident in 90 seconds

A checkout team reports intermittent failures. Did the service go down for everyone?

1. Open **Checkout interruptions**. The chart shows 28 failed journeys out of 540 checks. **London** starts expanded so you can compare its three clients with Berlin and Lisbon.
2. Select **DNS** in the assessment. Each of the 28 failures stopped at name resolution. No TCP or HTTP result exists for those attempts.
3. Open **View evidence and limits** in Overview. The other sites passed all 72 simultaneous comparison checks. A local resolver or path issue is worth investigating. The trace cannot establish which component broke.
4. Choose a custom UTC window from **09:00 to 09:33**. The last observed interval still has failures. Extend it to **09:35** and recovery remains unconfirmed. At **09:36**, the sample at 09:35 completes three consecutive clean intervals for every affected client.
5. **Export report** as Markdown for a support handoff, or JSON for further analysis. **Trace JSON** exports the complete, replayable input.

Try **Dispatch service incidents** to see overlapping faults or **Unconfirmed recovery** to see why missing telemetry matters.

## Run from source

Use Node.js 22.13 or newer with npm. TypeScript is the only development dependency. The browser app, CLI and local file server have no runtime package dependencies.

```sh
npm ci --ignore-scripts
npm test
npm start
```

The viewer binds only to [127.0.0.1:8313](http://127.0.0.1:8313/). To choose another local port, run `npm start -- --port 8413`. Stop with Ctrl+C. Rebuild after editing source files.

| Command | What it does |
| --- | --- |
| `npm run check` | Type-checks the application in strict mode |
| `npm run build` | Compiles ES modules into `dist/` |
| `npm test` | Builds and runs the Node test suites |
| `npm run coverage` | Runs the suites with Node coverage instrumentation |
| `npm run demo` | Regenerates the self-contained `docs/index.html` |
| `npm run demo:check` | Verifies that the committed demo matches the sources |

## Reproduce a handoff

After building, use the same analysis engine without a browser.

```sh
node scripts/report.mjs --case checkout --from 0 --to 33
node scripts/report.mjs --case mixed --format json
node scripts/report.mjs examples/london.json
node scripts/report.mjs --help
```

Tick ranges include the start and exclude the end. Errors go to stderr and return exit code 2. [Example trace](examples/london.json) · [Expected handoff](examples/london-report.md)

## Design notes

- **First-failure accounting.** A failed lease stops DNS, TCP and HTTP. Skipped stages never increase pass counts.
- **Time-aligned controls.** Cross-site evidence uses only intervals containing the same failure signature. An adjacent healthy interval cannot act as a control.
- **Explicit uncertainty.** Single observations, conflicting signals and missing checks constrain the interpretation. The engine can show several patterns side by side.
- **Recovery that can be challenged.** A missing sample on an affected client resets the recovery streak. Cropping the trace never reads future outcomes.
- **Accessible exploration.** Use Tab to focus the chart or a site band, arrow keys to select a tick, and Enter to inspect it. The Evidence table exposes the underlying observations without relying on color.

[Decision model](docs/decision-model.md) · [Trace contract](docs/trace-format.md) · [Architecture and test strategy](docs/engineering.md)

## Scope and provenance

This portfolio project was developed with AI assistance. All built-in incidents are simulated. The results demonstrate the behavior of explicit rules on those scenarios and make no claim about production diagnostic accuracy.

Use synthetic, pseudonymous data only. The viewer performs passive analysis in browser memory. It does not probe networks, contact monitoring services or persist imported traces. Exported files can include client labels, so review them before sharing. The derived summaries describe evidence for a support engineer to investigate.
