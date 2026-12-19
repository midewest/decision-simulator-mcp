/**
 * The domain registry — the ONLY place in the codebase that imports the
 * concrete domain packs. Everything else (core engine, MCP shell) talks to
 * packs through the DomainPack interface.
 *
 * To add a domain pack: create it under src/domains/<name>/, import it
 * here, and push it into `packs`. See CONTRIBUTING.md.
 */

import type { DomainPack } from '../core/types.js';

// Packs are registered here as they are added. v1 ships two of them.
import { careerPack } from './career/index.js';
import { financialPack } from './financial/index.js';

const packs: DomainPack[] = [careerPack, financialPack];

export function listDomainPacks(): readonly DomainPack[] {
  return packs;
}

export function getDomainPack(name: string): DomainPack | undefined {
  return packs.find((p) => p.name === name);
}
