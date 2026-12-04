# Arcade4

4 jeux multi navigateur, 1 à 8 joueurs, sans serveur. Site statique + WebRTC pair-à-pair (PeerJS).

| Jeu | Joueurs | Principe |
|---|---|---|
| Neon Lines | 1-8 | Motos lumineuses, dernier survivant marque. Bonus B (boost), G (fantôme), X (bombe). |
| Bumper Arena | 1-8 | Auto-tamponneuses, arène qui rétrécit, dash pour éjecter. |
| Faux Mot | 3-8 | Bluff : un imposteur a un mot différent. Indices, vote, chance de vol. Thèmes au choix, paires perso possibles. |
| Faux Chiffre | 3-8 | Bluff : chacun répond par un chiffre à une question, l'imposteur a une question différente. Réponses révélées ensemble, débat, vote. Questions perso possibles. |

Premier à 5 pour Neon et Bumper.

## Déployer sur GitHub Pages

```bash
cd arcade4
git init && git add . && git commit -m "Arcade4"
git branch -M main
git remote add origin git@github.com:<toi>/arcade4.git
git push -u origin main
```

Puis sur GitHub : Settings > Pages > Source "Deploy from a branch" > `main` / `/ (root)`.
URL : `https://<toi>.github.io/arcade4/`

## Jouer

1. L'hôte ouvre le site, met un pseudo, "Créer une room".
2. Il envoie le lien (bouton "Copier le lien") ou le code à 5 caractères.
3. Les autres rejoignent. L'hôte choisit le jeu et lance.

L'hôte fait tourner la simulation : prendre comme hôte le PC le plus stable. Son onglet peut passer en arrière-plan sans ralentir la partie.

Contrôles : flèches ou ZQSD (AZERTY reconnu). Bumper : Espace = dash. Mobile : swipe (Neon), joystick à gauche + tap à droite (Bumper).

Compteur FPS / ping / qualité : touche F3 (ou `?debug` dans l'URL).

Son : bouton en haut ou touche M. Le ping de chaque joueur s'affiche dans le lobby (vert < 60 ms, jaune < 150 ms, rouge au-delà).
Faux Mot : le mot est masqué par défaut, clic pour l'afficher. L'onglet clignote quand c'est ton tour.

## Performances

Rendu pensé pour les PC sans accélération GPU du canvas : fonds, plateforme, palets et bonus pré-calculés en sprites, halo de Neon recalculé au plus toutes les 220 ms, aucun flou par image. Qualité adaptative : si une image dépasse ~21 ms, la résolution interne baisse (jusqu'à 50 %) puis remonte quand ça va mieux. Mesuré sur un PC sans GPU : Neon 71 → 4,5 ms par image, Bumper 77 → 10 ms.

Bumper envoie 60 états/s, interpolation adaptative selon la gigue réseau, et ton propre palet est affiché sans délai d'interpolation. Neon affiche ton virage dès l'appui.

## Faux Mot : banque de mots

7 395 paires réparties en 39 thèmes (fruits, métiers, sports, pays, villes, plats, high-tech...). Chaque thème est découpé en petits groupes de mots très proches (citron / pamplemousse / clémentine, faucon / épervier / buse) : une paire ne mélange jamais deux groupes, donc les deux mots se ressemblent toujours.

L'hôte coche les thèmes dans le lobby (aucun coché = tous). Le choix est mémorisé dans son navigateur. Les paires sont tirées sans remise par thème : aucune ne revient avant que le thème soit épuisé. Le thème de la manche s'affiche à la révélation. Les paires perso du lobby passent en priorité.

## Faux Chiffre

92 paires de questions dont les réponses tombent dans les mêmes fourchettes (« Sur 10, ta peur des araignées ? » / « Sur 10, ta peur du vide ? »). Déroulé : chacun lit sa question, écrit un chiffre libre (7, 9.5, 2h30, 14/07, 50 %...), les réponses sont révélées en même temps avec la question des civils, débat puis vote.

Réponse : 16 caractères max, au moins un chiffre, seulement `0-9 + - / : . , % ° h k x ~ < > = € $ ( )`. Filtré à la saisie et revalidé par l'hôte. Questions perso dans le lobby : `question civils | question imposteur`, une par ligne.

## Réseau / WARP

- Signalisation via le broker public PeerJS (`0.peerjs.com`), puis trafic direct entre navigateurs.
- Sur le même LAN, la connexion passe en général directement.
- Si un joueur sous WARP ne peut pas rejoindre ("Délai dépassé") : PeerJS bascule normalement sur son relais TURN public. Si ça bloque encore, couper WARP le temps de la partie, ou activer l'accès LAN dans WARP.
- Un réseau d'entreprise/école qui bloque WebRTC empêchera le jeu.

## Relais TURN (indispensable avec WARP)

Les relais publics de PeerJS sont hors service (DNS mort). Sans relais, un joueur dont la liaison directe échoue (WARP, pare-feu, Wi-Fi qui isole les appareils) reste bloqué. Le bouton "Tester ma connexion" de l'accueil montre ce qui passe.

Solution : relais TURN Cloudflare (1000 Go/mois gratuits) + petit Worker qui distribue des identifiants temporaires (6 h). La clé reste côté Worker, jamais dans le site.

1. Tableau de bord Cloudflare > Realtime > TURN Server > Create : noter le **Key ID** et l'**API token** (affiché une seule fois).
2. Déployer le Worker :
   ```bash
   cd worker
   npx wrangler@4 login
   npx wrangler@4 secret put TURN_KEY_ID
   npx wrangler@4 secret put TURN_KEY_API_TOKEN
   npx wrangler@4 deploy
   ```
3. Mettre l'URL affichée + `/ice` dans `js/config.js` :
   ```js
   export const TURN_ENDPOINT = 'https://arcade4-turn.<ton-sous-domaine>.workers.dev/ice';
   ```
4. `git push`. "Tester ma connexion" doit passer "Relais TURN" au vert.

Worker : n'accepte que `GET /ice` depuis les origines de `ALLOWED_ORIGINS` (`worker/wrangler.toml`, ajouter le domaine Cloudflare Pages si utilisé), 10 requêtes/min par IP, erreurs génériques. Limite connue : l'origine est vérifiable seulement côté navigateur, un script peut l'usurper ; le débit limité et la durée de 6 h bornent l'abus. Domaine perso pour le Worker : l'ajouter aussi au `connect-src` de `index.html`.

## Test local

```bash
python3 -m http.server 8000 --bind 127.0.0.1
```

Ouvrir `http://localhost:8000` dans plusieurs onglets.

## Sécurité

- Horloge de jeu dans un Web Worker : la partie ne ralentit pas si l'onglet de l'hôte passe en arrière-plan.
- Ping toutes les 2 s : un client muet depuis 12 s est éjecté, un hôte muet depuis 9 s déclenche "Connexion perdue" côté clients.
- L'hôte est autoritaire : chaque entrée client est validée (types, bornes, tour de jeu, rôle). Limite 90 msg/s et 1 Ko par message client.
- Textes joueurs (pseudo, indices) nettoyés et affichés via `textContent`, jamais en HTML.
- CSP stricte, PeerJS 1.5.5 et polices Orbitron / Rajdhani (licence OFL, dossier `fonts/`) vendorisés : aucun CDN. Codes room via `crypto.getRandomValues`.
- Limite connue : l'hôte peut tricher (il voit tout l'état dans la console, y compris l'imposteur de Faux Mot). Normal sans serveur tiers.
- Limite connue : quiconque connaît le code peut rejoindre tant que la room n'est pas pleine ou en partie.
