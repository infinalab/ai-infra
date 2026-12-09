import type { LabId, PanelDef } from '@/content/types';
import { panels as a } from './a/panels';
import { panels as b } from './b/panels';
import { panels as c } from './c/panels';
import { panels as d } from './d/panels';
import { panels as e } from './e/panels';
import { panels as f } from './f/panels';

/** Every operable panel of the six labs. Chapters embed panels by id; the lab pages list them. */
export const PANELS: PanelDef[] = [...a, ...b, ...c, ...d, ...e, ...f];
export const panelById = (id: string) => PANELS.find((p) => p.id === id);
export const panelsOf = (lab: LabId) => PANELS.filter((p) => p.lab === lab);
export const panelPath = (p: PanelDef) => `/labs/${p.lab}/${p.slug}`;
