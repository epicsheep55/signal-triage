# Decision model

Signal Triage answers three questions about a selected interval.

1. Which observed step failed first?
2. Which other clients saw that symptom at the same time?
3. Do the affected clients show sustained recovery before the cutoff?

All classifications are deterministic. They apply to the observations supplied to this model. They guide the next question for a support engineer. Any operational change requires an independent investigation.

## Count the first failure once

A trace describes one service with an expected HTTP 2xx response. Each sample is one attempt. The evaluator follows the ordered stages below and stops at the first failure.

| Stage | Successful outcome | Failed outcome | Skipped if |
| --- | --- | --- | --- |
| DHCP | Bound lease | No offer or expired lease | Never |
| DNS | Name resolved | Timeout, SERVFAIL or NXDOMAIN | Lease was unusable |
| TCP | Connected | Timeout or refusal | No address was resolved |
| HTTP | 200–299 | 300–599 or timeout | TCP did not connect |

A missing sample is a coverage gap. A skipped stage is an explicit `null` in a recorded journey. Neither contributes a pass.

For each stage after DHCP, the number attempted must equal attempts at the preceding stage minus its failures. The sum of first failures across the four stages must equal the failed observation count. The tests check these invariants across 96 windows covering all eight cases.

## Distinguish symptoms from interpretations

The stage view counts failed steps. The findings view groups those failures by a signature useful for investigation. Every observed failure belongs to exactly one group. Groups sort by count, then latest occurrence, then identifier. A high-volume earlier issue can remain first even if a smaller issue is still ongoing. The time window and timeline make that distinction visible.

| Signature | Condition | Main limitation |
| --- | --- | --- |
| DHCP lease failure | Lease unusable | No inference of exhaustion from a single lost offer |
| DNS resolution failure | DNS failed | Local path, resolver and record issues can look similar |
| TCP connection failure | TCP failed | A timeout and a refusal are different clues, both occur before HTTP |
| HTTP service errors | HTTP 5xx | A gateway may originate the response |
| Unexpected HTTP response | HTTP 3xx or 4xx | Some services intentionally redirect or require authorization |
| HTTP response timeout | Connected without a timely response | A stalled route and a slow application can look alike |
| Wi-Fi impairment suspected | Timeout after a bound lease on Wi-Fi, signal ≤ −75 dBm and loss ≥ 20% together | The correlation may be incidental |

Wireless suspicion takes priority over a timeout signature only when all its conditions coincide in the same record. The first failed stage remains unchanged. A poor signal on a successful request, an explicit DNS response or a TCP refusal does not trigger this override.

A DHCP group receives the narrower title **DHCP pool pressure likely** only if at least two failed lease observations show utilization ≥ 95% and they account for at least 75% of that group. Missing utilization cannot establish pressure. These thresholds are assumptions for this synthetic exercise. Adjust them for other environments with labeled data.

## Same-time controls

For each signature, collect the set of affected sites at each tick in which that signature occurred. At each such tick, remove checks belonging to that signature, then count the other observed checks at affected sites and at other sites. A peer with another failure remains in the denominator. Missing checks do not. Each control is counted once per signature and tick, even if three clients in one site show the same failure.

In the checkout case, London contributes 28 failed DNS checks across 12 intervals. There are 36 possible London checks in those intervals, leaving eight unaffected local checks. Berlin and Lisbon contribute six additional controls per interval, or 72 total. All 72 passed. This supports a location-specific investigation while leaving the actual cause open.

## Evidence labels

These describe repetition of the symptom and comparison data. They are qualitative. No probability or production accuracy claim is attached.

- **Limited** is the starting point, including all one-interval observations.
- **Moderate** needs at least two affected ticks plus either two affected clients or a passing same-site control.
- **Strong** additionally needs at least three affected ticks, two affected clients, full coverage, no competing signatures, and either simultaneous cross-site impact or at least one successful control. Wi-Fi suspicion and HTTP timeouts cannot exceed moderate.

These are deliberately conservative. For example, an entire single-site fleet can fail every check and still lack the comparison data required for strong evidence.

## Metrics

- The success percentage uses observed journeys as its denominator. A zero denominator has no rate.
- Each elapsed duration sums recorded DNS, TCP and HTTP milliseconds, including timeouts and failed steps. An unusable lease supplies no such duration. The panel explicitly excludes those samples.
- For a sorted sequence of `n` durations, P95 uses the one-based index `ceil(0.95 × n)`. The headline uses all eligible samples. The chart computes a percentile within each tick and breaks the line when no duration exists.
- Impact counts distinct clients with at least one failure in the selected window. Heatmap rows summarize failure counts per site or client. A partially failed interval can also have missing samples. Inspect it for the breakdown.

## Recovery state machine

Use only samples in the half-open window `[from, to)`. With failures present, collect every client that failed at any point in that window. Starting after the last failed tick, increment a streak only when every such client has a successful recorded observation. Any gap resets that streak and removes an earlier verification time. A new failure moves the last-failure boundary.

| Observations at the cutoff | State |
| --- | --- |
| No records | No observations |
| No failures and complete coverage | No observed failures |
| No failures and missing records | Coverage gap |
| A failure in the final interval | Active at cutoff |
| After a failure, at least one affected client missing in the final interval | Coverage gap |
| One or two clean intervals for all affected clients | Verifying recovery |
| Three or more consecutive clean intervals through the cutoff | Recovered |

The verification timestamp is the third success in the final uninterrupted streak. The window may still contain other coverage gaps. Those remain visible in the assessment.

For the default case, the last failure is at tick 32. The first three subsequent successful ticks are 33, 34 and 35. An exclusive end of 35 includes only ticks 33 and 34. An end of 36 permits verification. A window beginning at tick 33 never sees the outage, so it cannot claim recovery from it.

[Back to the workbench guide](../README.md)
