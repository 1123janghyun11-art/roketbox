import { createClient } from '@supabase/supabase-js';
import { PARTS_MAP } from '../data/partsCatalog';
import { PlacedPart, RocketBlueprint } from '../types/rocket';
import { PartSkin } from '../types/parts';

const MAX_PARTS = 250;
const MAX_BLUEPRINT_BYTES = 64 * 1024;
const PAGE_SIZE = 100;
const PART_SKINS: PartSkin[] = [
  'classic',
  'saturn',
  'cryo',
  'stainless',
  'carbon',
  'gold',
];

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export const isCommunityLibraryConfigured = Boolean(
  supabaseUrl && supabasePublishableKey
);

const supabase = isCommunityLibraryConfigured
  ? createClient(supabaseUrl, supabasePublishableKey)
  : null;

export type CommunityBlueprintStatus =
  | 'idle'
  | 'loading'
  | 'ready'
  | 'error'
  | 'unconfigured';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteVector(value: unknown): value is [number, number, number] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every((coordinate) => typeof coordinate === 'number' && Number.isFinite(coordinate))
  );
}

function isPlacedPart(value: unknown): value is PlacedPart {
  if (!isRecord(value)) return false;
  const isSkin = PART_SKINS.some((skin) => value.skin === skin);
  return (
    typeof value.instanceId === 'string' &&
    typeof value.partId === 'string' &&
    Object.hasOwn(PARTS_MAP, value.partId) &&
    isFiniteVector(value.position) &&
    isFiniteVector(value.rotation) &&
    (typeof value.parentId === 'string' || value.parentId === null) &&
    (value.attachType === 'root' ||
      value.attachType === 'top' ||
      value.attachType === 'bottom' ||
      value.attachType === 'radial') &&
    typeof value.stage === 'number' &&
    Number.isInteger(value.stage) &&
    value.stage >= 0 &&
    isSkin
  );
}

function parseBlueprint(value: unknown): RocketBlueprint | null {
  if (!isRecord(value) || !Array.isArray(value.parts) || value.parts.length > MAX_PARTS) {
    return null;
  }
  const parts = value.parts;
  if (
    typeof value.id !== 'string' ||
    typeof value.name !== 'string' ||
    typeof value.createdAt !== 'number' ||
    !Number.isFinite(value.createdAt) ||
    !parts.every(isPlacedPart) ||
    (value.nameKo !== undefined && typeof value.nameKo !== 'string') ||
    (value.description !== undefined && typeof value.description !== 'string') ||
    (value.descriptionKo !== undefined && typeof value.descriptionKo !== 'string')
  ) {
    return null;
  }

  return {
    id: value.id,
    name: value.name,
    nameKo: value.nameKo,
    description: value.description,
    descriptionKo: value.descriptionKo,
    parts,
    createdAt: value.createdAt,
  };
}

function requireSupabase() {
  if (!supabase) {
    throw new Error('The public blueprint library is not configured.');
  }
  return supabase;
}

export async function listCommunityBlueprints(): Promise<RocketBlueprint[]> {
  const client = requireSupabase();
  const { data, error } = await client
    .from('blueprints')
    .select('id, name, description, blueprint, created_at')
    .order('created_at', { ascending: false })
    .limit(PAGE_SIZE);

  if (error) throw new Error(`Could not load the public library: ${error.message}`);

  return data.map((row) => {
    const blueprint = parseBlueprint(row.blueprint);
    if (!blueprint) {
      throw new Error('The public library contains an invalid blueprint.');
    }

    return {
      ...blueprint,
      id: row.id,
      name: row.name,
      description: row.description,
      createdAt: Date.parse(row.created_at),
    };
  });
}

export async function publishCommunityBlueprint(
  blueprint: RocketBlueprint
): Promise<RocketBlueprint> {
  const client = requireSupabase();
  const serialized = JSON.stringify(blueprint);
  const byteLength = new TextEncoder().encode(serialized).byteLength;

  if (!blueprint.name.trim() || blueprint.name.trim().length > 64) {
    throw new Error('Rocket names must be between 1 and 64 characters.');
  }
  if (blueprint.parts.length > MAX_PARTS) {
    throw new Error(`Blueprints can contain up to ${MAX_PARTS} parts.`);
  }
  if (byteLength > MAX_BLUEPRINT_BYTES) {
    throw new Error('This blueprint is too large to publish (maximum 64 KB).');
  }

  const { data, error } = await client
    .from('blueprints')
    .insert({
      name: blueprint.name.trim(),
      description: (blueprint.descriptionKo ?? blueprint.description ?? '').slice(0, 240),
      blueprint,
      part_count: blueprint.parts.length,
    })
    .select('id, name, description, blueprint, created_at')
    .single();

  if (error) throw new Error(`Could not publish the blueprint: ${error.message}`);

  const publishedBlueprint = parseBlueprint(data.blueprint);
  if (!publishedBlueprint) {
    throw new Error('Supabase returned an invalid saved blueprint.');
  }

  return {
    ...publishedBlueprint,
    id: data.id,
    name: data.name,
    description: data.description,
    createdAt: Date.parse(data.created_at),
  };
}
