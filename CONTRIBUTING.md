# Contribuer à Helios Mobile

Tout le monde peut contribuer : récupérer le code, l'essayer, commenter, le modifier et pousser ses changements.
**N'attendez pas le mainteneur.** Si vous avez une idée ou un résultat, venez avec : une pull request qui marche et
qui montre ce qu'elle améliore fait plus avancer le projet qu'une question restée sans réponse.

Une seule règle ne se discute pas : **personne ne pousse directement sur `master`**, pas même le mainteneur. Tout
passe par une pull request, et c'est là qu'on discute de ce qui entre.

## Le chemin d'une contribution

1. **Récupérez le code.**
   - Vous êtes collaborateur du dépôt : `git clone git@github.com:S-dev237/helios-mobile.git`.
   - Sinon : faites un *fork* sur GitHub, puis clonez votre fork. Tout le reste est identique.
2. **Créez une branche** à partir de `master` à jour :
   ```bash
   git switch master && git pull
   git switch -c feat/export-pdf
   ```
   Préfixes : `feat/` (nouveauté), `fix/` (correction), `docs/`, `refactor/`, `test/`, `chore/` (outillage).
3. **Travaillez, et poussez aussi souvent que vous voulez** sur votre branche : elle est à vous.
4. **Ouvrez une pull request vers `master`** tôt, en brouillon (*draft*) si ce n'est pas fini. Les autres voient
   ce que vous faites, commentent, et la CI vous dit tout de suite si quelque chose casse.
5. **Discutez, corrigez**, puis passez la PR en « Ready for review ».
6. **Elle est fusionnée** quand les conditions ci-dessous sont remplies. N'importe quel collaborateur du dépôt peut le faire.

Pour commenter le travail d'un autre, pas besoin d'ouvrir une PR : les commentaires se font directement sur les
lignes de sa pull request, ou dans une *issue*.

## Les conditions pour entrer dans `master`

GitHub les vérifie lui-même : tant qu'une condition manque, le bouton de fusion reste bloqué.

| Condition | Pourquoi |
|---|---|
| **CI « Application » verte** : lint, types, tests Jest, tests du contrat, `expo-doctor` | L'application compile et ne régresse pas. |
| **CI « Serveur » verte** : types, tests contre PostgreSQL et Mosquitto, build | Le serveur et l'application parlent toujours le même contrat. |
| **Une approbation** d'un autre contributeur | Au moins deux personnes ont lu chaque changement. La dernière personne à avoir poussé ne peut pas approuver sa propre PR. |
| **Toutes les conversations résolues** | Une remarque ne se perd pas : on la corrige, ou on explique pourquoi non. |
| **Branche à jour avec `master`** | Les tests ont tourné sur le code tel qu'il sera après la fusion. |

Un nouveau commit après une approbation l'annule : la personne qui relit doit revoir la dernière version.
Les PR sont fusionnées en *squash* (un commit par PR) et la branche est supprimée ensuite.

## Avant de pousser : lancez la CI chez vous

```bash
npm ci
npm run lint
npm run typecheck
npm test
npx expo-doctor
```

Si vous touchez au serveur (Docker et Node 22 nécessaires) :

```bash
cd server
npm ci
npm run typecheck
npm run services   # PostgreSQL et Mosquitto
npm test
```

Si tout passe chez vous, la CI passera aussi.

## Écrire une bonne pull request

- **Une PR, un sujet.** Deux changements sans rapport : deux PR. Une petite PR se relit en dix minutes ; une
  énorme attend des jours.
- **Montrez le résultat** : une capture d'écran ou une courte vidéo pour un changement visible, une mesure pour une
  optimisation, le test qui échouait avant pour une correction.
- **Dites comment vous l'avez essayé** : Android, iOS, Expo Go, mode simulation ou serveur.
- **Ajoutez un test** quand vous corrigez un bug ou ajoutez une règle métier (`src/domain`, `src/application`).
- Le modèle de PR vous rappelle tout cela à l'ouverture.

## Relire le travail des autres

Relire est une contribution à part entière, et la seule façon de faire avancer les PR des autres.

- Commentez sur les lignes concernées, et dites si c'est **bloquant** ou une simple **suggestion**.
- Essayez le code si vous pouvez : `gh pr checkout <numéro>`, puis `npm start`.
- Approuvez quand vous fusionneriez vous-même le code en l'état. Il n'a pas besoin d'être parfait, seulement
  meilleur qu'avant.

## Règles propres au projet

- **Expo.** Installez une dépendance avec `npx expo install <paquet>`, jamais `npm install <paquet>` : c'est ce qui
  garde des versions compatibles avec le SDK. Les dossiers `ios/` et `android/` sont générés, ne les ajoutez pas.
- **Routes.** Les écrans vivent dans `src/app/` (Expo Router) ; composants, hooks et utilitaires restent en dehors.
- **Secrets.** Rien de secret dans le dépôt : `.env` est ignoré, seul `.env.example` est partagé. Une clé poussée
  par erreur doit être changée, l'effacer de l'historique ne suffit pas.
- **Documentation.** Le dépôt ne garde que le `README.md`, ce guide, le cahier de conception et le dictionnaire de
  données (`docs/serveur/`). Si votre changement modifie la conception ou les données, mettez-les à jour dans la
  même PR.

## Signaler un bug ou proposer une idée

Ouvrez une *issue* (onglet **Issues**, bouton **New issue**) avec le modèle qui correspond. Pas besoin d'attendre
qu'on vous l'attribue : si vous voulez la traiter, dites-le en commentaire et ouvrez la PR.
