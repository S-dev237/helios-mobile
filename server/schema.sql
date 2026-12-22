-- Base « helios » du serveur Helios (WBS 6.2.3), PostgreSQL 17. Expliqué dans
-- docs/serveur/conception.md, §5, et champ par champ dans docs/serveur/dictionnaire-de-donnees.md.
-- À exécuter une fois, par le propriétaire de la base :  psql -v ON_ERROR_STOP=1 -1 -d helios -f schema.sql
-- Tous les instants sont en temps universel (timestamptz) ; seuls les jours sont à l'heure du site.

create table trackers (
  id                    text primary key,
  dev_eui               text not null unique check (dev_eui ~ '^[0-9a-f]{16}$'),
  name                  text not null,
  site_name             text not null,
  latitude              double precision not null check (latitude between -90 and 90),
  longitude             double precision not null check (longitude between -180 and 180),
  utc_offset_min        smallint not null,
  cycle_period_s        integer not null default 300 check (cycle_period_s between 60 and 3600),
  uplink_every_cycles   smallint not null default 1 check (uplink_every_cycles > 0),
  night_uplink_period_s integer not null default 1800 check (night_uplink_period_s > 0)
);

-- Une ligne par trame reçue. La trame brute est gardée : on peut la décoder de nouveau si le format est corrigé.
create table frames (
  id                  bigint generated always as identity primary key,
  tracker_id          text not null references trackers,
  deduplication_id    uuid not null unique,               -- donné par ChirpStack : une trame relivrée est ignorée
  received_at         timestamptz not null,               -- l'heure de ChirpStack, pas celle de l'insertion
  tracker_clock       timestamptz not null,               -- l'heure envoyée par le suiveur, telle quelle
  at                  timestamptz not null,               -- l'heure retenue : celle du suiveur si elle est crédible
  day                 date not null,                      -- le jour de « at », à l'heure du site
  state               text not null check (state in ('tracking', 'sleep', 'hibernation', 'safety')),
  azimuth             real not null,
  tilt                real not null,
  correction_azimuth  real not null,
  correction_tilt     real not null,
  correction_mode     text not null check (correction_mode in ('astronomical', 'panel', 'ldr')),
  power_mobile        real not null check (power_mobile >= 0),
  power_fixed         real not null check (power_fixed >= 0),
  energy_mobile       real not null check (energy_mobile >= 0),
  energy_fixed        real not null check (energy_fixed >= 0),
  energy_tracker      real not null check (energy_tracker >= 0),
  battery_volts       real not null,
  temperature_mobile  real not null,
  temperature_fixed   real not null,
  temperature_ambient real not null,
  humidity            real not null check (humidity between 0 and 100),
  faults              text[] not null default '{}',
  rssi                smallint,                           -- qualité de la liaison radio
  snr                 real,
  payload             bytea not null
);
create index frames_by_reception on frames (tracker_id, received_at desc);
create index frames_by_day on frames (tracker_id, day, received_at);

-- Ce qui est arrivé mais n'a pas pu être lu : à montrer, jamais à jeter en silence.
create table rejected_frames (
  id          bigint generated always as identity primary key,
  dev_eui     text not null,
  received_at timestamptz not null,
  port        smallint,
  payload     bytea,
  reason      text not null
);

create table weather (
  tracker_id  text not null references trackers,
  at          timestamptz not null,
  cloud_cover real not null check (cloud_cover between 0 and 100),   -- %
  irradiance  real not null check (irradiance >= 0),                 -- W/m²
  source      text not null default 'Open-Meteo',
  primary key (tracker_id, at)
);

-- Une ligne par épisode. L'identifiant « règle-début » est stable : le recalculer ne crée pas de doublon.
create table alerts (
  id              text primary key,
  tracker_id      text not null references trackers,
  rule            text not null,
  raised_at       timestamptz not null,
  cleared_at      timestamptz,
  acknowledged_at timestamptz,
  announced_at    timestamptz,                            -- vide : le cas « faut-il notifier ? » reste à traiter
  check (cleared_at >= raised_at)
);
create index alerts_recent on alerts (tracker_id, raised_at desc);
create index alerts_to_announce on alerts (raised_at) where announced_at is null;

create table commands (
  id           uuid primary key default gen_random_uuid(),
  tracker_id   text not null references trackers,
  request      jsonb not null check (request ->> 'type' in ('cycle', 'hibernation', 'correction', 'clock')),
  status       text not null default 'sent' check (status in ('sent', 'acknowledged', 'failed')),
  requested_at timestamptz not null default now(),
  expires_at   timestamptz not null,
  settled_at   timestamptz,
  queue_ids    uuid[] not null default '{}',               -- un par envoi : l'accusé de ChirpStack porte l'un d'eux
  attempted_at timestamptz,                                -- dernier envoi
  check ((status = 'sent') = (settled_at is null))
);
create index commands_recent on commands (tracker_id, requested_at desc);
-- Une seule commande de chaque type en attente, même si deux téléphones l'envoient au même instant.
create unique index commands_one_pending on commands (tracker_id, (request ->> 'type')) where status = 'sent';

create table phones (
  token         text primary key check (token ~ '^Expo(nent)?PushToken\[[A-Za-z0-9_-]+\]$'),
  registered_at timestamptz not null default now()
);

-- L'énergie de chaque jour : la somme des hausses des cumuls. Une trame perdue ne change rien, et si le suiveur
-- redémarre en pleine journée avec des cumuls remis à zéro, ce qui était déjà produit n'est pas oublié.
create view daily_energy as
select tracker_id, day,
       round(sum(mobile)::numeric, 2)::real  as mobile,
       round(sum(fixed)::numeric, 2)::real   as fixed,
       round(sum(tracker)::numeric, 2)::real as tracker,
       bool_or(regulated)                    as regulated
from (
  select tracker_id, day, 'battery_regulated' = any (faults) as regulated,
         case when energy_mobile  >= lag(energy_mobile)  over w then energy_mobile  - lag(energy_mobile)  over w else energy_mobile  end as mobile,
         case when energy_fixed   >= lag(energy_fixed)   over w then energy_fixed   - lag(energy_fixed)   over w else energy_fixed   end as fixed,
         case when energy_tracker >= lag(energy_tracker) over w then energy_tracker - lag(energy_tracker) over w else energy_tracker end as tracker
  from frames
  window w as (partition by tracker_id, day order by received_at)
) as steps
group by tracker_id, day;

-- Les gains du cahier des charges (§5.2), jour par jour.
create view daily_gain as
select tracker_id, day, mobile, fixed, tracker, regulated,
       (mobile - fixed) / nullif(fixed, 0)           as gross_gain,
       (mobile - tracker - fixed) / nullif(fixed, 0) as net_gain,
       tracker / nullif(mobile, 0)                   as tracker_share
from daily_energy;

-- Chaque trame avec la météo la plus proche avant elle, si elle date de moins d'une heure (WBS 6.3.2).
create view frames_with_weather as
select f.*, w.cloud_cover, w.irradiance
from frames f
left join lateral (
  select cloud_cover, irradiance
  from weather
  where tracker_id = f.tracker_id and at <= f.at and at > f.at - interval '1 hour'
  order by at desc
  limit 1
) w on true;

-- Deux comptes, chacun avec le strict nécessaire. Leur mot de passe se fixe ensuite avec \password, jamais ici.
do $$ begin create role helios_app login; exception when duplicate_object then null; end $$;
grant select on all tables in schema public to helios_app;
grant insert on frames, rejected_frames, weather, alerts, commands, phones to helios_app;
grant update (cycle_period_s) on trackers to helios_app;
grant update (cleared_at, acknowledged_at, announced_at) on alerts to helios_app;
grant update (status, settled_at, queue_ids, attempted_at) on commands to helios_app;
grant update (registered_at), delete on phones to helios_app;

-- Grafana : lecture seule, et sans les jetons des téléphones.
do $$ begin create role helios_grafana login; exception when duplicate_object then null; end $$;
grant select on trackers, frames, rejected_frames, weather, alerts, commands,
                daily_energy, daily_gain, frames_with_weather to helios_grafana;
alter role helios_grafana set default_transaction_read_only = on;
alter role helios_grafana set statement_timeout = '15s';
