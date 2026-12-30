# Synthetic trace contract · version 1

Use **Import → Fill example** to try an editable trace. The CLI and browser share [one parser](../src/trace.ts). [The example file](../examples/london.json) includes two clients and six intervals.

Only use artificial names and measurements. Do not attach production logs, account data, addresses or credentials.

## Minimal valid file

This input covers 09:00 through 09:02 UTC. At 09:00 the client fails during name resolution. At 09:01 the sample is missing. At 09:02 it passes. The resulting state is **Verifying recovery**.

```json
{
  "version": 1,
  "title": "Office interruption",
  "service": "inventory",
  "startUtc": "2026-05-21T09:00:00Z",
  "intervalSeconds": 60,
  "ticks": 3,
  "clients": [
    { "id": "LON-01", "site": "London", "link": "wired" }
  ],
  "samples": [
    {
      "tick": 0,
      "client": "LON-01",
      "rssiDbm": null,
      "lossPct": 0,
      "poolPct": 68,
      "dhcp": "bound",
      "dns": { "status": "timeout", "ms": 1200 },
      "tcp": null,
      "http": null
    },
    {
      "tick": 2,
      "client": "LON-01",
      "rssiDbm": null,
      "lossPct": 0,
      "poolPct": 68,
      "dhcp": "bound",
      "dns": { "status": "ok", "ms": 8 },
      "tcp": { "status": "ok", "ms": 25 },
      "http": { "status": 200, "ms": 133 }
    }
  ]
}
```

## Limits and values

The input is a single UTF-8 JSON object, at most 2 MiB. A leading byte-order mark is permitted. All fields listed here are required. Extra fields and unknown versions are rejected. Input samples can be unordered. The parser normalizes them by tick and then by client ID.

| Root field | Accepted value |
| --- | --- |
| `version` | Number `1` |
| `title` | Human label up to 64 characters |
| `service` | Identifier up to 40 characters. One service per file |
| `startUtc` | UTC timestamp in `YYYY-MM-DDTHH:mm:ssZ` format, year 2000–2099 |
| `intervalSeconds` | Whole number from 5 to 300 |
| `ticks` | Whole number from 3 to 120 |
| `clients` | 1–18 distinct client entries |
| `samples` | Up to `ticks × clients.length` observations. Zero is allowed |

Each client has a unique case-sensitive `id` (identifier up to 16 characters), a `site` (human label up to 22 characters) and a `link` of `wired` or `wifi`. Site names group clients using exact equality. Identifiers contain ASCII letters, digits and hyphens, starting with a letter or digit. Human labels also allow internal spaces, commas, periods, apostrophes and parentheses. Leading and trailing whitespace are rejected.

| Sample field | Accepted value |
| --- | --- |
| `tick` | Whole number from 0 to `ticks - 1` |
| `client` | Existing client identifier |
| `rssiDbm` | Wi-Fi signal strength, integer −120 to −1, or `null`. Must be `null` on wired clients |
| `lossPct` | Integer 0–100 or `null` |
| `poolPct` | Integer 0–100 or `null` |
| `dhcp` | `bound`, `no_offer` or `expired` |
| `dns` | Timed step with `ok`, `timeout`, `servfail` or `nxdomain` status |
| `tcp` | Timed step with `ok`, `timeout` or `refused` status |
| `http` | Timed step with an integer HTTP status 200–599 or the string `timeout` |

A timed step contains exactly `status` and `ms`. The duration is an integer 0–60,000. A step that was never reached must be `null`. A reached step must have a complete outcome. Once any stage fails, all downstream stages must be skipped.

Each client has at most one observation per tick. Omit the entire sample when the observation is unavailable. Do not insert a fabricated failure, guaranteed pass or placeholder object.

The timestamp for tick `k` equals `startUtc + k × intervalSeconds`. Range endpoints are zero-based and half-open. UTC values crossing midnight appear with `+1d` in the time picker.

## Round-trip behavior

- **Trace JSON** preserves normalized observations for replay. It always covers the full file.
- **Report JSON** contains derived outcomes, counts and peer comparisons from the selected window. Its schema is separate and it cannot be imported as a trace.
- **Markdown** contains a handoff summary. Review all exported labels before sharing.

[Decision model](decision-model.md) · [Back to the workbench guide](../README.md)
