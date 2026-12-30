# Sample import

**checkout-api** · Recovered

Window from 2026-05-21T09:31:00Z up to but excluding 2026-05-21T09:37:00Z. One interval every 60 seconds.

## Impact

- 2 failed out of 12 observed checks (0 missing).
- Successful checks · 83.3%
- P95 elapsed across timed journeys · 610 ms
- Affected clients · LON-01
- Affected sites · London
- First and last failed checks · 2026-05-21T09:31:00Z and 2026-05-21T09:32:00Z

All affected clients passed 3 consecutive checks by 09:35 UTC and stayed clear through the cutoff.

## Stage accounting

| Stage | Attempted | Failed | Skipped |
| --- | ---: | ---: | ---: |
| DHCP | 12 | 0 | 0 |
| DNS | 12 | 2 | 0 |
| TCP | 10 | 0 | 2 |
| HTTP | 10 | 0 | 2 |

## DNS resolution failure

Limited evidence · 2 of 2 failures · London · 1 client

First observed 2026-05-21T09:31:00Z. Last observed 2026-05-21T09:32:00Z.

Clients · LON-01

Clients could not resolve the service name. Connection and HTTP checks were skipped.

- 2 × Timeout
- 2/2 checks at other sites passed during those intervals.

**Limits**

- A failed lookup alone cannot distinguish a resolver outage from a path problem or an invalid record.
- Only one client showed this signature.

**Next check**

Compare resolver logs with the affected sites and time window. Check for record changes and upstream delays.

---

Based on supplied samples only. Evidence strength describes repeated symptoms, not root-cause certainty.

Elapsed time sums measured DNS, TCP and HTTP durations, including timeouts. Checks without a timed stage are excluded. Missing observations are excluded from the success rate.
