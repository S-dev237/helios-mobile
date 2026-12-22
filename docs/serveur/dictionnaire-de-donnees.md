# Dictionnaire de données du serveur Helios

Toutes les données de la base `helios`, avec leur sens, leur unité et leur origine. La structure est dans
[`schema.sql`](../../server/schema.sql), les raisons de ces choix dans [`conception.md`](conception.md), §5.

**Lire les tableaux**

- **Nom** : le nom dans la base. 🔑 : identifiant de la ligne. ↗ : renvoie à une autre table.
- **Vide** : `oui` si la donnée peut manquer.
- **Origine** : `trame` (envoyée par le suiveur), `ChirpStack`, `serveur` (calculée ou décidée par `helios-server`),
  `Open-Meteo`, `application` ou `équipe` (saisie à l'installation).
- Les instants sont en temps universel. Les jours sont à l'heure du site.

| Table | Contenu | Une ligne par |
| --- | --- | --- |
| [`trackers`](#trackers--suiveurs) | Suiveurs et leurs réglages | suiveur |
| [`frames`](#frames--trames) | Mesures reçues | trame |
| [`rejected_frames`](#rejected_frames--trames-refusées) | Trames illisibles | trame refusée |
| [`weather`](#weather--météo) | Relevés météo | relevé, toutes les 15 minutes |
| [`alerts`](#alerts--alertes) | Anomalies | épisode |
| [`commands`](#commands--commandes) | Commandes envoyées au suiveur | commande |
| [`phones`](#phones--téléphones) | Téléphones à prévenir | téléphone |

## `trackers` : suiveurs

| Nom | Sens | Type | Unité, valeurs | Vide | Origine |
| --- | --- | --- | --- | --- | --- |
| `id` 🔑 | Identifiant du suiveur | text | ex. `helios-1` | non | équipe |
| `dev_eui` | Identité LoRaWAN, unique | text | 16 chiffres hexadécimaux, en minuscules | non | équipe |
| `name` | Nom affiché | text | ex. `Helios` | non | équipe |
| `site_name` | Lieu | text | ex. `ENSPY, Yaoundé` | non | équipe |
| `latitude` | Latitude du site | double precision | degrés, −90 à 90, nord positif | non | équipe |
| `longitude` | Longitude du site | double precision | degrés, −180 à 180, est positif | non | équipe |
| `utc_offset_min` | Décalage avec le temps universel | smallint | minutes ; 60 au Cameroun | non | équipe |
| `cycle_period_s` | Temps entre deux ajustements de l'orientation | integer | secondes, 60 à 3 600 ; 300 au départ | non | serveur, après l'accusé d'une commande |
| `uplink_every_cycles` | Nombre de cycles entre deux trames, le jour | smallint | 1 ou plus ; 1 au départ | non | équipe |
| `night_uplink_period_s` | Temps entre deux trames, la nuit | integer | secondes ; 1 800 au départ | non | équipe |

## `frames` : trames

| Nom | Sens | Type | Unité, valeurs | Vide | Origine |
| --- | --- | --- | --- | --- | --- |
| `id` 🔑 | Numéro de la ligne | bigint | automatique | non | serveur |
| `tracker_id` ↗ | Suiveur qui a émis | text | `trackers.id` | non | serveur |
| `deduplication_id` | Numéro unique de la trame ; écarte les doublons | uuid | | non | ChirpStack |
| `received_at` | Heure de réception | timestamptz | temps universel | non | ChirpStack |
| `tracker_clock` | Heure donnée par le suiveur, telle quelle | timestamptz | temps universel | non | trame |
| `at` | Heure retenue pour la mesure | timestamptz | `tracker_clock`, ou `received_at` si l'écart dépasse 5 min | non | serveur |
| `day` | Jour de la mesure | date | jour de `at`, à l'heure du site | non | serveur |
| `state` | État du suiveur | text | [états](#états-du-suiveur) | non | trame |
| `azimuth` | Azimut commandé | real | degrés | non | trame |
| `tilt` | Inclinaison commandée | real | degrés | non | trame |
| `correction_azimuth` | Correction ajoutée en azimut | real | degrés, ±12,7 au plus | non | trame |
| `correction_tilt` | Correction ajoutée en inclinaison | real | degrés, ±12,7 au plus | non | trame |
| `correction_mode` | Mode de correction actif | text | [modes](#modes-de-correction) | non | trame |
| `power_mobile` | Puissance du panneau mobile | real | W, 0 ou plus | non | trame |
| `power_fixed` | Puissance du panneau fixe | real | W, 0 ou plus | non | trame |
| `energy_mobile` | Énergie du panneau mobile depuis minuit | real | Wh, 0 ou plus | non | trame |
| `energy_fixed` | Énergie du panneau fixe depuis minuit | real | Wh, 0 ou plus | non | trame |
| `energy_tracker` | Énergie prise par le suiveur depuis minuit | real | Wh, 0 ou plus | non | trame |
| `battery_volts` | Tension de la batterie mobile | real | V | non | trame |
| `temperature_mobile` | Température du panneau mobile | real | °C | non | trame |
| `temperature_fixed` | Température du panneau fixe | real | °C | non | trame |
| `temperature_ambient` | Température de l'air | real | °C | non | trame |
| `humidity` | Humidité de l'air | real | %, 0 à 100 | non | trame |
| `faults` | Défauts présents ; liste vide si tout va bien | text[] | [défauts](#défauts-signalés-par-le-suiveur) | non | trame, et serveur pour `clock_unreliable` |
| `rssi` | Force du signal radio reçu | smallint | dBm, négatif ; plus proche de 0 = meilleur | oui | ChirpStack |
| `snr` | Rapport signal sur bruit | real | dB | oui | ChirpStack |
| `payload` | Trame brute, pour la décoder de nouveau | bytea | 32 octets | non | ChirpStack |

## `rejected_frames` : trames refusées

| Nom | Sens | Type | Unité, valeurs | Vide | Origine |
| --- | --- | --- | --- | --- | --- |
| `id` 🔑 | Numéro de la ligne | bigint | automatique | non | serveur |
| `dev_eui` | Appareil qui a émis | text | peut être inconnu de `trackers` | non | ChirpStack |
| `received_at` | Heure de réception | timestamptz | temps universel | non | ChirpStack |
| `port` | Port LoRaWAN | smallint | 1 attendu | oui | ChirpStack |
| `payload` | Contenu brut | bytea | | oui | ChirpStack |
| `reason` | Raison du refus | text | ex. `31 octets au lieu de 32` | non | serveur |

## `weather` : météo

| Nom | Sens | Type | Unité, valeurs | Vide | Origine |
| --- | --- | --- | --- | --- | --- |
| `tracker_id` 🔑 ↗ | Suiveur dont le site est concerné | text | `trackers.id` | non | serveur |
| `at` 🔑 | Heure du relevé | timestamptz | temps universel | non | Open-Meteo |
| `cloud_cover` | Couverture nuageuse | real | %, 0 à 100 | non | Open-Meteo |
| `irradiance` | Ensoleillement sur un plan horizontal | real | W/m², 0 ou plus | non | Open-Meteo |
| `source` | Fournisseur | text | `Open-Meteo` | non | serveur |

## `alerts` : alertes

| Nom | Sens | Type | Unité, valeurs | Vide | Origine |
| --- | --- | --- | --- | --- | --- |
| `id` 🔑 | Règle et début ; le même à chaque recalcul | text | ex. `battery_low-1766316600000` (début en millisecondes Unix) | non | serveur |
| `tracker_id` ↗ | Suiveur concerné | text | `trackers.id` | non | serveur |
| `rule` | Anomalie | text | [défauts](#défauts-signalés-par-le-suiveur) ou [anomalies](#anomalies-trouvées-par-le-serveur) | non | serveur |
| `raised_at` | Début | timestamptz | temps universel | non | serveur |
| `cleared_at` | Fin ; jamais avant le début | timestamptz | vide : l'anomalie dure encore | oui | serveur |
| `acknowledged_at` | Prise en compte par une personne | timestamptz | vide : pas encore vue | oui | application |
| `announced_at` | Notification traitée : envoyée, ou jugée inutile | timestamptz | vide : reste à traiter | oui | serveur |

## `commands` : commandes

| Nom | Sens | Type | Unité, valeurs | Vide | Origine |
| --- | --- | --- | --- | --- | --- |
| `id` 🔑 | Identifiant, celui que l'application affiche | uuid | automatique | non | serveur |
| `tracker_id` ↗ | Suiveur visé | text | `trackers.id` | non | serveur |
| `request` | Demande | jsonb | [contenu](#contenu-dune-commande) | non | application |
| `status` | Avancement | text | `sent` envoyée, `acknowledged` acquittée, `failed` échouée | non | serveur |
| `requested_at` | Heure de la demande | timestamptz | temps universel | non | serveur |
| `expires_at` | Abandon si aucun accusé avant cette heure | timestamptz | quatre périodes d'émission après la demande | non | serveur |
| `settled_at` | Heure de l'accusé ou de l'échec | timestamptz | vide tant que `status` vaut `sent` | oui | serveur |
| `queue_ids` | Numéro de chaque envoi dans la file de ChirpStack ; l'accusé porte l'un d'eux | uuid[] | `{}` tant que rien n'est parti | non | serveur |
| `attempted_at` | Dernier envoi à ChirpStack | timestamptz | vide : pas encore envoyée | oui | serveur |

Une seule commande de chaque type peut attendre à la fois, par suiveur.

## `phones` : téléphones

| Nom | Sens | Type | Unité, valeurs | Vide | Origine |
| --- | --- | --- | --- | --- | --- |
| `token` 🔑 | Adresse de notification du téléphone. Donnée privée : Grafana ne la voit pas | text | `ExponentPushToken[…]` | non | application |
| `registered_at` | Dernière inscription | timestamptz | temps universel | non | serveur |

## Données calculées

Ce sont des vues : elles sont recalculées à chaque lecture, et jamais saisies.

| Vue | Nom | Sens | Unité | Calcul |
| --- | --- | --- | --- | --- |
| `daily_energy`, `daily_gain` | `tracker_id`, `day` | Suiveur et jour | | |
| `daily_energy`, `daily_gain` | `mobile`, `fixed`, `tracker` | Énergies du jour | Wh | Somme des hausses des cumuls |
| `daily_energy`, `daily_gain` | `regulated` | Jour où une batterie pleine a bridé un panneau | vrai, faux | Au moins une trame avec `battery_regulated` |
| `daily_gain` | `gross_gain` | Gain brut | rapport (0,25 = 25 %) | (mobile − fixe) ÷ fixe |
| `daily_gain` | `net_gain` | Gain net | rapport | (mobile − suiveur − fixe) ÷ fixe |
| `daily_gain` | `tracker_share` | Part de l'énergie prise par le suiveur | rapport | suiveur ÷ mobile |
| `frames_with_weather` | `cloud_cover`, `irradiance` | Météo de la trame, avec toutes les données de `frames` | %, W/m² | Dernier relevé, s'il a moins d'une heure |

Les gains sont vides si le panneau fixe n'a rien produit. Les jours régulés ne comptent pas dans les moyennes : la
comparaison y est faussée.

## Listes de valeurs

### États du suiveur

| Valeur | Code dans la trame | Sens |
| --- | --- | --- |
| `tracking` | 0 | Suit le Soleil |
| `sleep` | 1 | Veille, la nuit |
| `hibernation` | 2 | Au repos, sur commande |
| `safety` | 3 | Position de sécurité, après un défaut |

### Modes de correction

| Valeur | Code dans la trame | Sens |
| --- | --- | --- |
| `astronomical` | 0 | Position calculée du Soleil, sans correction |
| `panel` | 1 | Le panneau mobile cherche la meilleure puissance |
| `ldr` | 2 | Les quatre capteurs de lumière guident le panneau |

### Défauts signalés par le suiveur

| Valeur | Bit | Repère | Sens | Gravité |
| --- | --- | --- | --- | --- |
| `servo_overcurrent` | 2 | T1 | Servomoteur en surintensité. Courant du servomoteur au-dessus du seuil pendant plus de 2 secondes. | critique |
| `clock_unreliable` | 3 | T2 | Horloge non fiable. Horodatage incohérent, ou écart de plus de 5 minutes avec le serveur. | critique |
| `correction_saturated` | 4 | T3 | Correction en butée. La correction atteint sa limite de ±5° à chaque cycle. | moyenne |
| `homing_drift` | 5 | T4 | Pas perdus sur l’inclinaison. Écart de plus de 1° constaté à la prise d’origine. | moyenne |
| `peripheral_missing` | 6 | T5 | Périphérique absent. Un périphérique I2C ne répond plus depuis deux cycles. | moyenne |
| `motion_voltage_drop` | 7 | E1 | Chute de tension en mouvement. Chute de plus de 0,5 V pendant un déplacement. | moyenne |
| `battery_low` | 8 | E4 | Batterie mobile faible. Tension de la batterie de la chaîne mobile sous le seuil de réserve. | critique |
| `battery_regulated` | 9 | E5 | Batterie en régulation. Batterie pleine : le régulateur limite le courant du panneau. | information |
| `homing_failed` | 10 |  | Prise d’origine impossible. Fin de course de l’inclinaison non atteinte dans la course maximale. | critique |
| `correction_suspended` | 11 |  | Correction suspendue. Puissance trop faible ou instable pour corriger l’orientation. | information |
| `ldr_inconsistent` | 12 |  | Mesures LDR incohérentes. Écart anormal entre les photorésistances, ou valeur hors plage. | moyenne |
| `panel_overheat` | 13 |  | Panneau trop chaud. Température d’un panneau au-dessus du seuil. | moyenne |
| `gps_missing` | 14 |  | Localisation absente. Aucune position GPS valide. | moyenne |
| `sd_failure` | 15 |  | Carte microSD en défaut. Erreur d’écriture sur la carte. | moyenne |

### Anomalies trouvées par le serveur

| Valeur | Repère | Sens | Gravité |
| --- | --- | --- | --- |
| `silent` |  | Système muet. Aucune trame reçue depuis plus de trois périodes d’émission. | critique |
| `low_production` |  | Production anormalement basse. Puissance du panneau mobile très inférieure à celle du panneau fixe. | moyenne |
| `tracker_consumption` | T6 | Suiveur trop gourmand. Consommation journalière du suiveur supérieure à 10 % de l’énergie du panneau mobile. | moyenne |
| `mobile_ratio_declining` | M3 | Avantage du suivi en baisse. Rapport d’énergie mobile sur fixe en baisse depuis plus de 5 jours. | moyenne |

### Contenu d'une commande

| `type` | Autres champs | Port | Sens |
| --- | --- | --- | --- |
| `cycle` | `seconds` : 60 à 3 600 | 10 | Changer le temps de cycle |
| `hibernation` | `active` : vrai ou faux ; `minutes` : durée, ou vide jusqu'à la reprise | 11 | Mettre au repos ou reprendre |
| `correction` | `mode` : un [mode](#modes-de-correction) | 12 | Changer le mode de correction |
| `clock` | aucun | 13 | Mettre l'horloge à l'heure |

## Correspondance avec l'application

L'API regroupe certains champs. Le détail est dans [`docs/api.md`](../api.md).

| Dans la base | Dans l'API |
| --- | --- |
| `received_at`, `correction_mode`, `battery_volts` | `receivedAt`, `correctionMode`, `batteryVolts` |
| `azimuth`, `tilt` | `panel.azimuth`, `panel.tilt` |
| `correction_azimuth`, `correction_tilt` | `correction.azimuth`, `correction.tilt` |
| `power_mobile`, `power_fixed` | `power.mobile`, `power.fixed` |
| `energy_mobile`, `energy_fixed`, `energy_tracker` | `energy.mobile`, `energy.fixed`, `energy.tracker` |
| `temperature_mobile`, `temperature_fixed`, `temperature_ambient` | `temperature.mobile`, `temperature.fixed`, `temperature.ambient` |
| `cloud_cover` | `weather.cloudCover` |
| `site_name`, `latitude`, `longitude`, `utc_offset_min` | `site.name`, `site.latitude`, `site.longitude`, `site.utcOffsetMin` |
| `uplink_every_cycles`, `night_uplink_period_s` | `uplinkPeriodS`, la période en vigueur, de jour ou de nuit |
| `tracker_clock`, `payload`, `rssi`, `snr`, `announced_at`, `expires_at`, `queue_ids`, `attempted_at` | non transmis |
