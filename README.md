# Helios Mobile

Application mobile (React Native / Expo) du **Projet Helios** — suiveur solaire autonome et connecté à deux axes (ENSPY, UE Électronique et Interfaçage, 2026/2027).

Le système Helios oriente automatiquement un panneau photovoltaïque selon la position du soleil (azimut et inclinaison), mesure ses performances (tension, courant, puissance, température, humidité) et transmet ses données via une liaison LoRaWAN. Cette application constitue l'interface de supervision mobile : suivi des mesures en temps réel, historique de production, et détection d'anomalies.

> Ce dépôt ne contient pour l'instant qu'une initialisation du projet (scaffold Expo/React Native) — l'implémentation des fonctionnalités reste à faire.

## Stack

- [Expo](https://expo.dev) / React Native
- TypeScript

## Démarrage

```bash
npm install
npm run start   # ou: npm run android / npm run ios / npm run web
```
