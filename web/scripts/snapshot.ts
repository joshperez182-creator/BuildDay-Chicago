/**
 * Saves the Aragon Ballroom's surroundings to public/data so the demo opens instantly
 * and keeps working if the city's API is slow. Run with `npm run snapshot`.
 */
import { writeFileSync } from 'node:fs';
import { loadArea } from '../src/lib/parking';

const area = await loadArea('Aragon Ballroom', [-87.658, 41.9694]);
const out = new URL('../public/data/aragon.json', import.meta.url);
writeFileSync(out, JSON.stringify(area));

const count = (kind: string) => area.curbs.filter((c) => c.kind === kind).length;
console.log(
  `curbs: ${area.curbs.length} (free ${count('free')}, metered ${count('metered')}, permit ${count('permit')})`,
);
console.log(`buildings: ${area.buildings.length}, venue found: ${area.buildings.some((b) => b.venue)}`);
