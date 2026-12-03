/**
 * Copies the files the app reads from backend/data into public/data, where Vite serves
 * them at /data/. Runs automatically before `npm run dev` and `npm run build`.
 */
import { cpSync, existsSync, mkdirSync } from 'node:fs';

const from = new URL('../../backend/data/', import.meta.url);
const to = new URL('../public/data/', import.meta.url);
const names = ['street_graph.json', 'parking_spots.json', 'sweeping_schedule.json', 'curbs'];

mkdirSync(to, { recursive: true });
for (const name of names) {
  const source = new URL(name, from);
  if (!existsSync(source)) {
    console.error(`Missing ${source.pathname}. Run backend/build_data.py first.`);
    process.exit(1);
  }
  cpSync(source, new URL(name, to), { recursive: true });
}
console.log(`Copied ${names.length} data sets from backend/data to public/data`);
