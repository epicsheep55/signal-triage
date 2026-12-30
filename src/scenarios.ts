import { validateTrace } from './trace.js';
import type { Client, Sample, Trace } from './trace.js';

export const scenarios = [
  { id: 'checkout', title: 'Checkout interruptions', service: 'checkout-api', summary: 'A burst of failures across three clients in London.' },
  { id: 'leases', title: 'New devices offline', service: 'inventory', summary: 'Two recently connected devices have no usable address.' },
  { id: 'connect', title: 'Orders queue stalled', service: 'order-sync', summary: 'A regional connection problem is still present at the cutoff.' },
  { id: 'upstream', title: 'Payment requests failing', service: 'payments', summary: 'Multiple sites fail together. Is the service back?' },
  { id: 'wireless', title: 'Intermittent scanner errors', service: 'stock-check', summary: 'One wireless terminal fails while its peers stay healthy.' },
  { id: 'mixed', title: 'Dispatch service incidents', service: 'dispatch', summary: 'Different symptoms overlap. Separate the evidence by layer.' },
  { id: 'gaps', title: 'Unconfirmed recovery', service: 'profile-api', summary: 'Missing client reports complicate the end of an incident.' },
  { id: 'baseline', title: 'Healthy reference window', service: 'checkout-api', summary: 'A baseline for comparing stage timings and response codes.' },
] as const;
export type ScenarioId = (typeof scenarios)[number]['id'];

function makeClients(): Client[] {
  return ['London', 'Berlin', 'Lisbon'].flatMap(site => [1, 2, 3].map(n => ({
    id: `${site.slice(0, 3).toUpperCase()}-0${n}`,
    site,
    link: n === 2 ? 'wifi' as const : 'wired' as const,
  })));
}

/** All values are generated locally. A given case has an identical trace on every load. */
export function scenario(id: ScenarioId): Trace {
  const item = scenarios.find(entry => entry.id === id);
  if (!item) throw new RangeError('Unknown example.');
  const clients = makeClients();
  const ticks = 60;
  let seed = 473;
  function randomBelow(max: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * max);
  }

  const samples: Sample[] = [];
  for (let tick = 0; tick < ticks; tick++) {
    for (const [index, source] of clients.entries()) {
      const variation = Math.round(38 * Math.sin(tick / 2.8) + 24 * Math.sin(tick / 0.92));
      const baseline = 73 + Math.max(0, variation + 36) + randomBelow(80);
      const sample: Sample = {
        tick, client: source.id,
        rssiDbm: source.link === 'wired' ? null : -48 - randomBelow(15),
        lossPct: randomBelow(3),
        poolPct: 59 + Math.floor(index / 3) * 8 + Math.floor(tick / 10),
        dhcp: 'bound',
        dns: { status: 'ok', ms: 7 + randomBelow(14) },
        tcp: { status: 'ok', ms: 12 + index * 2 + randomBelow(20) },
        http: { status: 200, ms: baseline },
      };

      const dnsFailure = (ms: number) => {
        sample.dns = { status: 'timeout', ms };
        sample.tcp = null;
        sample.http = null;
      };
      const tcpFailure = (status: 'refused' | 'timeout', ms: number) => {
        sample.tcp = { status, ms };
        sample.http = null;
      };

      switch (id) {
        case 'checkout': {
          const wave = [440, 590, 910, 800, 1050, 1290, 980, 860, 1170, 910, 610, 480];
          const impact = [1, 2, 3, 2, 3, 3, 3, 2, 3, 3, 2, 1];
          const offset = tick - 21;
          const timeout = wave[offset];
          if (timeout && index < impact[offset]!) dnsFailure(timeout - index * 15);
          if (index < 3 && (tick === 18 || tick === 34 || tick === 35)) sample.dns!.ms += 130;
          break;
        }
        case 'leases':
          if (index >= 6 && tick >= 15 && tick <= 42) {
            sample.poolPct = tick >= 22 && tick <= 39 ? 100 : 88;
            if (index < 8 && sample.poolPct === 100) {
              sample.dhcp = index === 6 ? 'no_offer' : 'expired';
              sample.dns = sample.tcp = sample.http = null;
            }
          }
          break;
        case 'connect':
          if (index >= 3 && index < 6 && tick >= 46) {
            if (tick % 4 === 0) tcpFailure('refused', 35);
            else tcpFailure('timeout', 1100 + randomBelow(220));
          }
          break;
        case 'upstream':
          if (tick >= 49 && tick <= 57 && (index + tick) % 4 !== 0) {
            sample.http = { status: tick % 3 ? 503 : 502, ms: 420 + randomBelow(740) };
          }
          break;
        case 'wireless':
          if (index === 7 && tick >= 17 && tick < 47 && tick % 4 !== 0) {
            sample.rssiDbm = -79 - randomBelow(10);
            sample.lossPct = 24 + randomBelow(40);
            if (tick % 2) dnsFailure(680 + randomBelow(360));
            else tcpFailure('timeout', 800 + randomBelow(160));
          }
          break;
        case 'mixed':
          if (index < 3 && tick >= 13 && tick <= 24) dnsFailure(790 + randomBelow(320));
          else if (index >= 3 && tick >= 21 && tick <= 25) sample.http = { status: 503, ms: 620 + randomBelow(190) };
          else if (index > 5 && tick >= 46 && tick <= 47) tcpFailure('refused', 18);
          else if (index === 2 && tick >= 52 && tick <= 54) sample.http = { status: 403, ms: 55 };
          break;
        case 'gaps':
          if (tick >= 50 && index === 3) continue;
          if (index === 3 && tick >= 44) sample.http = { status: 'timeout', ms: 1200 };
          if (tick === 29 || tick === 30) continue;
          break;
        case 'baseline':
          break;
      }
      samples.push(sample);
    }
  }

  return validateTrace({
    version: 1,
    title: item.title, service: item.service,
    startUtc: '2026-05-21T09:00:00Z',
    intervalSeconds: 60, ticks, clients, samples,
  });
}

/** A small excerpt for editing the wire format by hand. */
export function exampleTrace(): Trace {
  const t = scenario('checkout');
  return validateTrace({
    ...t, title: 'Sample import', startUtc: '2026-05-21T09:31:00Z', ticks: 6,
    clients: [t.clients[0], t.clients[3]],
    samples: t.samples.filter(s => ['LON-01', 'BER-01'].includes(s.client) && s.tick >= 31 && s.tick < 37)
      .map(s => ({ ...s, tick: s.tick - 31 })),
  });
}
