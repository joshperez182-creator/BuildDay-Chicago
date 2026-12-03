const FEET_PER_METRE = 3.28084;
const METRES_PER_MILE = 1609.344;

/** US road distances: feet under a tenth of a mile, miles above. */
export function formatDistance(metres: number): string {
  if (metres < METRES_PER_MILE / 10) {
    const feet = Math.max(10, Math.round((metres * FEET_PER_METRE) / 10) * 10);
    return `${feet} ft`;
  }
  const miles = metres / METRES_PER_MILE;
  return `${miles < 10 ? miles.toFixed(1) : Math.round(miles)} mi`;
}

export function formatDuration(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return rest ? `${Math.floor(minutes / 60)} hr ${rest} min` : `${Math.floor(minutes / 60)} hr`;
}
