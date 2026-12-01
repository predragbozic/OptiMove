create table calendar.platform_event_defaults (
  singleton boolean primary key default true check (singleton),
  event_type_id uuid references calendar.event_types(id) on delete set null
);

create table calendar.club_event_defaults (
  club_id uuid primary key references public.clubs(id) on delete cascade,
  event_type_id uuid references calendar.event_types(id) on delete set null
);
