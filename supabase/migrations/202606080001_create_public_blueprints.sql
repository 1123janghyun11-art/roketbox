create table if not exists public.blueprints (
  id uuid primary key default gen_random_uuid(),
  name text not null
    check (char_length(btrim(name)) between 1 and 64),
  description text not null default ''
    check (char_length(description) <= 240),
  blueprint jsonb not null
    check (jsonb_typeof(blueprint) = 'object'),
  part_count integer not null
    check (part_count between 0 and 250),
  created_at timestamptz not null default now(),
  constraint blueprints_parts_valid check (
    case
      when jsonb_typeof(blueprint -> 'parts') = 'array' then
        jsonb_array_length(blueprint -> 'parts') = part_count
        and jsonb_array_length(blueprint -> 'parts') <= 250
      else false
    end
  ),
  constraint blueprints_payload_size check (octet_length(blueprint::text) <= 65536)
);

alter table public.blueprints enable row level security;

grant select, insert on public.blueprints to anon;

drop policy if exists "Anyone can read public blueprints" on public.blueprints;
create policy "Anyone can read public blueprints"
  on public.blueprints
  for select
  to anon
  using (true);

drop policy if exists "Anyone can publish valid blueprints" on public.blueprints;
create policy "Anyone can publish valid blueprints"
  on public.blueprints
  for insert
  to anon
  with check (true);
