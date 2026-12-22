# Helios Mobile

Application de supervision du **Projet Helios**, suiveur solaire autonome et connecté à deux axes (ENSPY, UE Électronique
et Interfaçage, 2026/2027). Expo SDK 58, React Native, TypeScript.

- **Système** : état du suiveur, carte du ciel (Soleil et visée du panneau), puissances, batterie, températures.
- **Production** : courbes des panneaux mobile et fixe, énergies par jour, 7 et 30 jours, gain brut et net, export CSV.
- **Alertes** : anomalies du cahier des charges, avec la réaction du suiveur et la conduite à tenir.
- **Commandes** : hibernation, temps de cycle, mode de correction, remise à l'heure, et leur suivi.

## Démarrer

```bash
npm install
npm start          # puis « a » pour Android, « i » pour iOS, ou le QR code dans Expo Go
```

L'application s'ouvre sur une **simulation** : un suiveur virtuel à l'ENSPY, avec le vrai Soleil de Yaoundé. Dans les
réglages, on choisit l'heure et on provoque un défaut.

Pour essayer le mode serveur sans le serveur Helios :

```bash
npm run server     # http://<adresse de l'ordinateur>:4310, clé opérateur « helios »
```

Pendant qu'il tourne, taper `servo_overcurrent` provoque ce défaut, et `none` y met fin.

## Le serveur Helios

Le vrai serveur est dans `server/`. Sur un ordinateur, il tourne avec un faux suiveur (Docker et Node 22 nécessaires) :

```bash
cd server
npm install
cp .env.example .env
npm run services                  # PostgreSQL et Mosquitto
npm start                         # http://<adresse de l'ordinateur>:3200, clé opérateur « helios-dev »
npm run tracker -- --history 10   # dans un autre terminal : le faux suiveur, avec dix jours de mesures
npm run grafana                   # les tableaux de bord : http://127.0.0.1:3010
npm test                          # demande les services
```

Dans le terminal du faux suiveur, taper `battery_low` provoque ce défaut, et `none` y met fin.

**En ligne.** Dans `server/`, `sh deploy/publish.sh <accès ssh> <adresse IP>` lance les tests, puis installe ou met à jour le
serveur. L'application s'ouvre directement sur lui si son adresse est dans `.env` (modèle : `.env.example`) au moment où elle
est construite ; pour une construction par EAS, la même variable se règle avec `npx eas-cli@latest env:create`.

## Notifications push et mises à jour

Dans Expo Go et en simulation, les alertes sont des notifications locales. Le push et les mises à jour à distance
demandent une application compilée, et trois réglages à faire une seule fois :

1. **Projet EAS** : `npx eas-cli@latest init`, puis `npx eas-cli@latest update:configure`. Cela écrit `projectId` et
   `updates.url` dans `app.json`.
2. **Firebase (Android)** : créer une application Android `com.helios.supervision`, placer son `google-services.json` à la
   racine, et ajouter `"googleServicesFile": "./google-services.json"` sous `android` dans `app.json`.
3. **Clé FCM V1** : `npx eas-cli@latest credentials`, Android, *Push Notifications (FCM V1)*, avec la clé du compte de
   service Firebase. Cette clé est secrète : ne jamais la mettre dans le dépôt.

```bash
npx eas-cli@latest build --profile preview --platform android       # un APK à installer
npx eas-cli@latest update --channel preview --environment preview   # une mise à jour, sans réinstaller
```

## Vérifier

```bash
npm run typecheck
npm run lint
npm test           # domaine, simulation, et contrat HTTP contre le serveur de référence
```

## Documentation

- [Architecture](docs/architecture.md) : couches, CQRS, événements, décisions.
- [Contrat du serveur](docs/api.md) : ce que SG3 doit servir à l'application.
- [Conception du serveur](docs/serveur/conception.md) : ChirpStack, Node.js, PostgreSQL, Grafana, et le
  [dictionnaire de données](docs/serveur/dictionnaire-de-donnees.md).
- [Diagrammes UML](docs/uml/README.md) : cas d'utilisation, classes, paquetages, et les noms du code.

## Contribuer

Tout le monde peut proposer des changements : branche, pull request vers `master`, relecture par un autre
contributeur, CI verte. Le détail et les conditions d'acceptation sont dans [CONTRIBUTING.md](CONTRIBUTING.md).
