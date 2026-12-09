import type { IncidentDef } from './types';

const mods = import.meta.glob<{ incident: IncidentDef }>('./i*.ts', { eager: true });
export const INCIDENTS: IncidentDef[] = Object.entries(mods)
  .filter(([k]) => /\/i\d+\.ts$/.test(k))
  .map(([, m]) => m.incident)
  .filter(Boolean)
  .sort((a, b) => a.n - b.n);
export const incidentById = (id: string) => INCIDENTS.find((i) => i.id === id);
