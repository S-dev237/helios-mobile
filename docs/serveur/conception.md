---
title: Conception du serveur Helios
subtitle: Supervision, bloc 6 du WBS (SG3)
date: 22 décembre 2026
---

Ce document dit comment le serveur Helios est construit. Ce qu'il doit faire vient du cahier des charges v2, du cahier de
conception et du WBS ; ce qu'il échange avec l'application est dans [`docs/api.md`](../api.md). Le programme
est dans le dossier [`server`](../../server). Il est en ligne depuis le 22 décembre 2026, avec un **suiveur simulé** en
attendant le vrai (§12).

## 1. Choix retenus

| Besoin | Choix | Pourquoi |
| -------------------------- | ------------------------ | ------------------------------------------------------------ |
| Serveur réseau LoRaWAN | ChirpStack 4 | Réseau privé, sans quota journalier, et un accusé pour chaque commande |
| Programme | Node.js 22, TypeScript | Réutilise les règles d'alerte et le contrat de l'application |
| Base de données | PostgreSQL 17 | Déjà installé sur le serveur |
| Courbes et analyse | Grafana | Lit la base directement, sans rien programmer |
| Météo | Open-Meteo | Sans clé ; gratuit pour un usage non commercial, moins de 10 000 appels par jour |
| Hébergement | Un serveur Debian, joint par son adresse IP | Déjà en ligne, avec nginx |

Relevé sur ce serveur le 22 décembre 2026, après l'installation : Debian 13, 4 cœurs, 4,3 Go de mémoire disponibles, 16 Go de
disque libres. `helios-server`, Mosquitto et Grafana y tournent. Il reste à installer ChirpStack, sa passerelle logicielle
(Gateway Bridge) et Redis, quand la passerelle radio sera là.

## 2. Vue d'ensemble

![Architecture du serveur](architecture.svg)

**Le trajet d'une trame**

1. Le suiveur émet 32 octets par radio. La passerelle les transmet à ChirpStack, qui les déchiffre.
2. ChirpStack publie la trame dans Mosquitto. `helios-server` la reçoit, la décode, la vérifie et l'enregistre.
3. Les règles d'anomalies sont rejouées sur les dernières trames. Une nouvelle alerte est enregistrée, puis envoyée aux
   téléphones.
4. L'application et Grafana lisent la base.

Une commande fait le chemin inverse (§7).

**Un seul programme.** `helios-server` fait tout ce qui est propre à Helios : réception, météo, alertes, commandes, API.
Pour un suiveur et quelques téléphones, plusieurs services n'apporteraient que des pannes en plus. La séparation est dans
le code :

```
server/
  main.ts          réglages, démarrage et arrêt
  server.ts        assemble les pièces ; tâches de chaque minute
  link.ts          messages de ChirpStack, par Mosquitto
  codec.ts         octets ↔ trame et commandes
  ingest.ts        vérifie et enregistre une trame
  watch.ts         règles, alertes, silence, notifications
  commands.ts      envoi, accusés, nouvelles tentatives, abandons
  weather.ts       relevé Open-Meteo
  push.ts          envoi Expo
  api.ts           les routes de docs/api.md
  store.ts         toutes les requêtes SQL
  schema.sql       la base
  fake-tracker.ts  faux suiveur, sa passerelle et ChirpStack
  grafana/         les tableaux de bord
  tests/
```

Ce dossier vit dans le dépôt de l'application. Les règles (`src/domain`) et le contrat (`contract.ts`) n'existent ainsi
qu'une fois : le téléphone et le serveur ne peuvent pas se contredire. Quatre bibliothèques suffisent : `fastify` (HTTP),
`mqtt`, `pg` et `zod`.

## 3. Installation sur le serveur

Une seule adresse, `https://<adresse IP>`, et un seul port public, le 443, déjà ouvert. Il n'y a pas de nom de domaine. Une
seule commande installe ou met à jour, depuis `server/` :

```
sh deploy/publish.sh <accès ssh> <adresse IP>
```

Elle lance les tests, envoie le programme, puis exécute `deploy/install.sh` sur le serveur. On peut la relancer sans risque :
les données et les mots de passe déjà en place sont gardés.

| Service | Écoute, en local seulement | Accès public | Plafond de mémoire |
| -------------------- | ------------------------ | ---------------------------------------- | -------------------- |
| helios-server | 3200 | `/v1` | 256 Mo |
| Grafana | 3000 | `/grafana` | 512 Mo |
| Gateway Bridge | 3002 | chemins de Basics Station, avec clé | 64 Mo |
| ChirpStack | 8080 | aucun : tunnel SSH | 256 Mo |
| Mosquitto | 1883 | aucun | 64 Mo |
| Redis | 6379 | aucun | 64 Mo |

Le total des plafonds est d'environ 1,2 Go. Mesuré après l'installation : 44 Mo pour `helios-server`, 2 Mo pour Mosquitto,
209 Mo pour Grafana.

**HTTPS sur une adresse IP.** L'application refuse le `http` hors du réseau local, car la clé opérateur y circulerait en
clair. Il faut donc un certificat établi pour l'adresse IP elle-même :

- Let's Encrypt en délivre gratuitement, valables environ six jours. Le renouvellement est donc automatique : il est tenté
  quatre fois par jour (`helios-cert.timer`).
- La version de certbot fournie par Debian (4.0) ne sait pas les demander : Helios a la sienne, dans `/opt/helios/certbot`, et
  ses certificats sont à part, dans `/etc/helios/letsencrypt`.
- La preuve demandée par Let's Encrypt est lue en http, sur le site qui répond déjà à cette adresse : si ce site disparaît ou
  change de dossier, le renouvellement échoue.
- Un appareil qui se connecte à une adresse IP n'annonce aucun nom de site. Dans nginx, le site de Helios doit donc être celui
  par défaut du port 443.

**Ne pas gêner les services déjà présents**

- Bases séparées, `helios` et `chirpstack`, avec leurs propres comptes, limités à 10 connexions chacun.
- Un service systemd par programme, avec son plafond de mémoire et un compte sans droits.
- Un fichier nginx séparé, vérifié par `nginx -t` avant chaque rechargement.
- Gateway Bridge écoute par défaut sur le port 3001, déjà pris sur ce serveur : d'où le 3002.
- Le disque est plein à 79 % après l'installation (Grafana en prend 1,4 Go) : à surveiller.

**La passerelle radio** doit savoir parler **Basics Station** : la liaison passe alors par le port 443, chiffrée, avec une
clé propre à la passerelle. Le protocole plus ancien (Semtech UDP) n'est ni chiffré ni authentifié, et demanderait un port
de plus. C'est un critère d'achat.

**Réglages de ChirpStack à ne pas oublier**

- `qos=1` pour l'intégration MQTT. La valeur par défaut est 0, et des trames pourraient se perdre.
- `get_downlink_data_delay` : 100 ms par défaut, à porter vers 300 ms. C'est le temps laissé à `helios-server` pour répondre
  à une trame dans la même fenêtre radio (§7, remise à l'heure).

## 4. La trame

Le cahier de conception (tableau 4.3) fixe les champs, mais ni l'ordre des octets ni celui des bits. **Proposition à valider
avec le SG2** : octet de poids faible d'abord, comme l'ESP32 range ses nombres et comme LoRaWAN, dans les trames comme dans
les commandes.

| Octets | Champ | Type | Unité |
| --- | --- | --- | --- |
| 0–3 | horodatage | uint32 | secondes Unix |
| 4–5, 6–7 | azimut, inclinaison | int16 | 0,1° |
| 8, 9 | correction en azimut, en inclinaison | int8 | 0,1° |
| 10–11, 12–13, 14–15 | énergies mobile, fixe, suiveur | uint16 | 0,01 Wh |
| 16–17, 18–19 | puissances mobile, fixe | uint16 | 0,01 W |
| 20–21 | tension de la batterie mobile | uint16 | mV |
| 22–23, 24–25, 26–27 | températures mobile, fixe, ambiante | int16 | 0,1 °C |
| 28 | humidité | uint8 | % |
| 29 | mode (bits 0–1), temps de cycle (bits 2–7) | uint8 | minutes |
| 30–31 | mot d'état et de défauts | uint16 | bits |

**Le mot d'état.** Bits 0–1 : `0` suivi, `1` veille, `2` hibernation, `3` sécurité. Bits 2 à 15, les défauts :

| Bit | Défaut | Bit | Défaut |
| --- | --- | --- | --- |
| 2 | `servo_overcurrent` (T1) | 9 | `battery_regulated` (E5) |
| 3 | `clock_unreliable` (T2) | 10 | `homing_failed` |
| 4 | `correction_saturated` (T3) | 11 | `correction_suspended` |
| 5 | `homing_drift` (T4) | 12 | `ldr_inconsistent` |
| 6 | `peripheral_missing` (T5) | 13 | `panel_overheat` |
| 7 | `motion_voltage_drop` (E1) | 14 | `gps_missing` |
| 8 | `battery_low` (E4) | 15 | `sd_failure` |

Les 16 bits sont tous utilisés. Le temps de cycle prend les six bits libres de l'octet du mode : la trame reste à 32
octets, et `0` veut dire « non indiqué ». Le serveur connaît ainsi le cycle réel, même après un redémarrage du suiveur.

**Trame d'exemple**, pour que SG2 et SG3 vérifient leur code chacun de leur côté :

```
b8 0d 29 6b 6e 07 0f 01 0b fa 14 28 68 1f dc 00
a8 07 6c 07 aa 32 26 02 1d 02 15 01 3c 15 00 40
```

21 décembre 2026, 11 h 30 UTC ; azimut 190,2°, inclinaison 27,1° ; corrections +1,1° et −0,6° ; énergies 102,6, 80,4 et
2,2 Wh ; puissances 19,6 et 19 W ; batterie 12,97 V ; températures 55, 54,1 et 27,7 °C ; humidité 60 % ; mode panneau ;
cycle de 5 min ; suivi ; défaut `gps_missing`.

**Cadence.** Durée d'antenne calculée pour ces 32 octets (125 kHz), et espacement minimal pour rester sous 1 % du temps
d'émission, limite européenne prise ici comme hypothèse :

| Facteur d'étalement | SF7 | SF8 | SF9 | SF10 | SF11 | SF12 |
| --- | --- | --- | --- | --- | --- | --- |
| Durée d'une trame | 92 ms | 164 ms | 308 ms | 575 ms | 1,15 s | 2,14 s |
| Espacement minimal | 10 s | 17 s | 31 s | 58 s | 1 min 56 | 3 min 34 |

Une trame par cycle de 5 minutes passe donc à tous les débits. Propositions : une trame par cycle le jour, une toutes les
30 minutes la nuit et en hibernation, et **une trame immédiate à chaque changement d'état**. Sans elle, le passage à la cadence de nuit serait
pris pour une panne. Cette trame-là doit partir en mode confirmé : si elle se perdait, « Système muet » serait annoncé à tort
jusqu'à la suivante.

## 5. La base de données

![Schéma de la base](base.svg)

Le script complet est [`schema.sql`](../../server/schema.sql). Chaque donnée est expliquée, avec son unité et son origine, dans le
[dictionnaire de données](dictionnaire-de-donnees.md).

- **La trame brute est gardée.** Si l'ordre des bits change, on décode de nouveau l'historique.
- **Deux heures.** `received_at` est celle de ChirpStack, `tracker_clock` celle du suiveur. Au-delà de 5 minutes d'écart, le
  serveur ajoute le défaut `clock_unreliable` et retient l'heure de réception.
- **L'énergie du jour est calculée, pas stockée** : c'est une vue, donc toujours en accord avec les trames. Elle additionne
  les hausses des cumuls : ni une trame perdue, ni un redémarrage du suiveur ne faussent le total.
- **Les doublons sont refusés par la base** : trame relivrée, alerte recalculée, deux commandes du même type en attente.
- **Deux comptes** : `helios_app` ne peut pas effacer de mesure ; `helios_grafana` lit seulement, sans voir les jetons des
  téléphones.

**Essai du 22 décembre 2026**, sur PostgreSQL 17 avec une année de trames simulées, une toutes les 5 minutes (105 120
lignes) : 42 Mo pour cette table, bilan annuel en 25 ms, bilan de 30 jours en 2 ms. Un redémarrage simulé à midi laisse
l'énergie du jour inchangée. Il n'est donc utile ni de découper les tables ni d'effacer d'anciennes mesures.

## 6. Les traitements

| Cas | Ce que fait le serveur |
| ---------------------------------- | ---------------------------------------------------------------------------- |
| Trame en double | Ignorée : même numéro ChirpStack |
| Trame perdue | Rien à réparer : la suivante porte les cumuls |
| Mauvaise longueur ou valeur impossible | Rangée dans `rejected_frames` avec la raison, visible dans Grafana |
| `helios-server` arrêté | Mosquitto garde les trames (session persistante) ; elles sont lues au redémarrage, avec leur vraie heure |
| Base arrêtée | La trame n'est pas confirmée à Mosquitto, qui la garde ; nouvel essai toutes les 5 secondes |
| Internet coupé à la passerelle | Trames perdues ; les cumuls et la carte microSD gardent l'essentiel |

**Météo.** Un appel toutes les 15 minutes, soit 96 par jour : nuages (%) et ensoleillement (W/m²). Ce sont des valeurs de
modèle, pas des mesures faites sur le site. En cas d'échec, l'application reçoit `null` et les alertes continuent. Chaque
trame est associée au dernier relevé, s'il a moins d'une heure.

**Alertes.** À chaque trame, les règles de `src/domain/monitoring/rules.ts` sont rejouées sur 24 heures, ou depuis le début
de la plus ancienne alerte ouverte. L'identifiant est `règle-début` : rejouer ne crée jamais de doublon.

- `tracker_consumption` (T6) et `mobile_ratio_declining` (M3) sont calculées à la fin de chaque journée. Pour M3, le cahier
  des charges demande « hors météo » : seuls comptent les jours où l'ensoleillement moyen de jour dépasse 300 W/m², valeur
  de départ à ajuster aux essais, et où la batterie n'a pas été régulée.
- **Système muet** : vérifié chaque minute, après trois périodes d'émission sans trame, selon la cadence de jour ou de nuit,
  et seulement si le serveur est lui-même relié à Mosquitto depuis une minute.
  L'alerte est notifiée, mais absente de `GET /alerts` : l'application la calcule elle-même.
- **Notification** : l'alerte est d'abord enregistrée, puis envoyée, puis marquée `announced_at`. Si le serveur s'arrête entre
  les deux, elle repart au redémarrage et remplace la première sur le téléphone.

## 7. Les commandes

![Vie d'une commande](commande.svg)

Le suiveur est en classe A : il n'écoute qu'après avoir émis. Une commande part donc à la trame suivante, et son accusé
revient avec celle d'après.

- **Confirmation.** Les commandes partent en mode confirmé. L'accusé du suiveur, transmis par ChirpStack, fait passer la
  commande à « acquittée ». Il prouve la réception ; l'effet se lit dans les trames suivantes (mode, état, cycle).
- **Échec.** Sans accusé, la commande est renvoyée. Chaque envoi a son propre numéro dans la file de ChirpStack
  (`queue_ids`) : un accusé tardif retrouve quand même sa commande. Après quatre périodes d'émission, elle passe à « échouée ».
- **Refus.** Les règles de l'application (`src/domain/control`) sont revérifiées sur le serveur : valeur hors limites, déjà
  active, ou commande du même type en attente. Si Mosquitto est
  injoignable, la commande est refusée tout de suite.
- **Temps de cycle.** Une fois l'accusé reçu, `cycle_period_s` est mis à jour, et le délai du silence avec lui.
- **Quota.** Un réseau ChirpStack privé n'en a pas : l'API répond `null`.

**Remise à l'heure.** Une heure mise en file à l'avance serait fausse à l'arrivée, d'une période entière. Deux solutions :

1. **À préférer** : le suiveur demande l'heure au réseau (`DeviceTimeReq`), une fois par jour. ChirpStack y répond seul, et
   RadioLib sait le demander.
2. La commande du port 13 est envoyée **à l'arrivée d'une trame**, avec l'heure de cet instant, et expire après 10 secondes.
   Si elle manque la fenêtre radio, elle repart à la trame suivante avec une heure neuve.

## 8. Grafana

Grafana sert à l'analyse et à la soutenance ; l'application, au suivi quotidien. Trois tableaux de bord, enregistrés en
fichiers dans le dépôt (`server/grafana`) :

1. **État** : dernière trame, dernier contact, défauts, batterie, qualité radio, trames refusées.
2. **Production** : puissances et énergies des deux panneaux, avec l'ensoleillement.
3. **Campagne** : gain brut et net par jour, consommation du suiveur, jours régulés signalés.

Les alertes ne sont pas réglées dans Grafana : elles auraient alors deux sources.

## 9. Sécurité

- Un seul port public, en HTTPS. ChirpStack, Mosquitto et Redis n'écoutent qu'en local, avec mot de passe.
- **Commandes et acquittements** : clé opérateur obligatoire. Les lectures sont libres, comme prévu dans `docs/api.md`.
- nginx limite le nombre de requêtes par adresse. Le nombre de téléphones inscrits est plafonné à 100.
- Grafana : un compte par personne, inscription fermée, accès anonyme coupé.
- Clés LoRaWAN : OTAA, une clé propre au suiveur, jamais dans le dépôt. Les autres secrets sont dans
  `/etc/helios`, lisibles par le seul administrateur.

## 10. Exploitation

- **Sauvegarde** : chaque nuit, `pg_dump` de la base `helios`, 14 jours gardés dans `/var/backups/helios`. La base `chirpstack`,
  qui contiendra les clés du suiveur, s'y ajoutera. **Il manque encore une copie hors du serveur**, et l'essai d'une
  restauration avant la campagne de mesures.
- **Si le serveur tombe** : systemd relance les services. Mais un serveur éteint ne peut pas prévenir, et les
  téléphones inscrits ne surveillent plus eux-mêmes. Un service externe doit donc interroger `/v1/health` et envoyer un
  courriel en cas d'échec. Cette route vérifie la base et Mosquitto.
- **Mise à jour** : `deploy/publish.sh` lance les tests, envoie le programme, vérifie `/v1/health` et remet la version
  précédente si la nouvelle ne répond pas.
- **Journaux** : `journalctl -u helios-server`.

## 11. Essais

| Essai | Résultat attendu |
| ---------------------------------------------------------- | ---------------------------------------------------- |
| Décoder la trame d'exemple | Les valeurs du §4 |
| Faux suiveur : la simulation de l'application publie dans Mosquitto | Toute la chaîne fonctionne sans matériel |
| Test du contrat (`tools/contract.test.ts`) sur le vrai serveur | Mêmes réponses que le serveur de référence |
| Arrêt de `helios-server` pendant 10 minutes | Aucune trame perdue, aucune alerte en double |
| Même trame envoyée deux fois | Une seule ligne |
| Suiveur débranché | « Système muet » notifié après trois périodes |
| Commande d'hibernation réelle | Acquittée en deux périodes au plus |
| Fichier CSV de la microSD comparé à la base | Mêmes mesures |

Les essais qui se passent de matériel sont automatiques et réussis : `npm test` dans `server/`, puis `npm run test:outage`,
qui arrête vraiment la base et Mosquitto. L'arrêt y dure quelques secondes, pas 10 minutes. Les deux derniers essais du
tableau, et la portée radio, attendent le suiveur réel.

## 12. Ordre de réalisation

1. **Base, décodage et faux suiveur** : ne dépendent ni du matériel ni de la passerelle (WBS 6.2).
2. **API** : l'application quitte la simulation (6.4).
3. **Météo, alertes et notifications** (6.3, 6.5).
4. **Commandes** (6.7).
5. **Grafana** (6.6).
6. **Installation** sur le serveur (6.8.1), sauf ChirpStack.
7. **Passerelle et suiveur réels**, puis essais du §11.

Les étapes 1 à 6 sont faites. ChirpStack s'installe avec l'étape 7.

**Le suiveur simulé.** Le service `helios-demo` joue le suiveur, sa passerelle et ChirpStack. L'application l'affiche sous le nom
« Helios (simulation) » : ses mesures sont inventées, seule la météo est vraie. Quand le vrai suiveur arrive :

1. l'enregistrer dans `trackers` sous l'identifiant `helios-1` : l'application passe à lui tout de suite ;
2. mettre l'identifiant de l'application ChirpStack dans `/etc/helios/server.env` ;
3. arrêter la simulation avec `systemctl disable --now helios-demo`, puis effacer les lignes du suiveur `simulation`.

## 13. À décider

**Avec le SG2**

| Question | Proposition |
| -------------------------------- | ------------------------------------------------------------------------------ |
| Ordre des octets et des bits | Tableaux du §4 |
| Cadence de nuit | 30 minutes, et une trame confirmée à chaque changement d'état |
| Cumuls d'énergie | Remis à zéro à minuit, heure du site, et conservés après un redémarrage |
| Régulation de la batterie **fixe** | La trame n'a pas sa tension. Le suiveur mesure déjà celle du panneau fixe : si elle monte pendant que le courant baisse, le régulateur bride. Il lève alors `battery_regulated`, pour l'une ou l'autre chaîne. À vérifier au banc |
| Lampe de décharge de la chaîne mobile | La brancher avant l'INA219 de consommation (0x44). Après, elle serait comptée dans l'énergie prise par le suiveur, et le gain net serait faux |
| Correction en mode LDR | Le champ s'arrête à ±12,7° : borner la valeur envoyée |
| Heure | `DeviceTimeReq` une fois par jour |

**Dans l'équipe**

- **Fréquences** : confirmer la bande autorisée au Cameroun (868 MHz envisagée) avant d'acheter la passerelle et le module.
- **Passerelle** : compatible Basics Station, avec Internet sur le site.
- **Passerelle et adresse IP** : vérifier avant l'achat que le modèle accepte un certificat établi pour une adresse IP. Sinon,
  installer Gateway Bridge sur la passerelle elle-même, avec notre propre certificat.
- **Copie des sauvegardes** : sur quelle machine.
- **Open-Meteo** : relire les conditions d'utilisation avant la mise en service, et citer la source.
