# 🍲 Mes Recettes

Mon livre de recettes **dynamique**, installable sur Android (Samsung…) et iPhone, que je peux connecter à **n'importe quelle IA**.

## Ce que fait l'appli

- 📖 **Livre de recettes** : photos, emoji, catégories, tags, favoris, note ★, recherche (titre, ingrédient, tag), filtre « < 30 min ».
- ⚖️ **Portions ajustables** : les quantités se recalculent (½, ¼… bien affichés).
- 👩‍🍳 **Mode cuisine** : une étape à la fois en gros caractères, écran qui reste allumé, **minuteurs** détectés automatiquement (« cuire 20 min » → bouton minuteur).
- 🛒 **Liste de courses** : ajout des ingrédients d'une recette en un geste, cases à cocher, partage (Messages, WhatsApp…).
- 📤 **Partage** d'une recette en texte, **export / import** en `.json`.
- 📴 **Hors ligne** : tout est stocké sur l'appareil (IndexedDB).

### ✨ Avec l'IA

- **Inventer une recette** à partir d'une envie ou du fond du frigo.
- **Importer** une recette copiée d'un site / d'un message → mise en forme automatique.
- **Photo** d'une page de livre, d'une fiche manuscrite ou d'un plat → recette.
- **Enrichir une fiche** : astuces de chef, variantes, accords vins, estimation nutritionnelle, substitutions, conservation, cuisiner avec des enfants, question libre. Les réponses sont gardées dans la fiche.
- **Créer une version** : végétarienne, vegan, sans gluten, sans lactose, plus légère, express, festive… ou ce que tu veux.
- **Compléter / corriger** une fiche.
- **Menu de la semaine** à partir de tes recettes : idées libres ou menu sauvegardable, avec contrôle et validation avant ajout.

### 🤖 Quelle IA ?

Dans **Réglages → Mon IA** :

| Mode | Clé ? | Pour qui |
|---|---|---|
| **Copier-coller** (par défaut) | Non | Marche avec *toutes* les IA (ChatGPT, Claude, Gemini, Le Chat, Copilot…), même gratuites : l'appli prépare le message, tu le colles dans ton IA, tu recolles la réponse. |
| **Claude** (Anthropic) | Oui | Clé sur console.anthropic.com |
| **Gemini** (Google) | Oui | Clé gratuite sur aistudio.google.com |
| **Compatible OpenAI** | Oui | ChatGPT/OpenAI, Mistral, OpenRouter (des centaines de modèles), Groq, DeepSeek, Ollama/LM Studio en local, ou n'importe quel service compatible. |

La clé API reste **uniquement en mémoire pendant la session** et n’est envoyée qu’au service choisi. Elle est oubliée au rechargement et n’est jamais incluse dans une sauvegarde. Le mode copier-coller reste disponible et gratuit, sans clé.

**Format ouvert** : le format JSON d'une recette est affiché dans Réglages ; n'importe quelle IA peut produire un fichier que l'appli importe.

## 📱 Installer sur ton téléphone

**Android (Samsung Galaxy S25+, etc.)**
- **Chrome** : menu ⋮ → **« Ajouter à l'écran d'accueil »** (ou « Installer l'application ») → **Installer**.
- **Samsung Internet** : menu ≡ → **« Ajouter la page à »** → **« Écran d'accueil »**.
- Ou dans l'appli : **Réglages → 📲 Installer l'appli** (quand le navigateur le propose).

**iPhone**
1. Ouvre l'adresse de l'appli dans **Safari**.
2. Bouton **Partager** ⬆︎ → **« Sur l'écran d'accueil »** → **Ajouter**.

L'appli s'ouvre alors en plein écran avec son icône, comme une vraie appli.

## 🌐 Mise en ligne

L'appli est un simple site statique (HTML/CSS/JS, aucune installation, aucun serveur).

- **GitHub Pages** : le workflow `.github/workflows/pages.yml` publie uniquement depuis la branche principale choisie pour la production. Les branches de travail exécutent les tests sans déploiement.
  Activer une fois : *Settings → Pages → Source : GitHub Actions*. Adresse : `https://sandra33660.github.io/recette/`.
  ⚠️ Pages est gratuit pour un dépôt **public** (un dépôt privé demande un abonnement GitHub payant).
- Ou glisser le dossier de l'appli sur **app.netlify.com/drop** (gratuit, 30 secondes).

## 🧑‍💻 Tester en local

```bash
python3 -m http.server 8000
# puis http://localhost:8000
```

## Fichiers

```
  index.html            page unique
  styles.css            design (clair / sombre automatique, adapté iPhone)
  app.js                écrans : recettes, fiche, édition, IA, courses, réglages, mode cuisine
  ai.js                 connecteurs IA + prompts
  db.js                 stockage local (IndexedDB)
  util.js               ingrédients, quantités, photos, JSON
  domain.js             validation, sauvegarde, courses, planning, frigo, minuteurs
  test/                 tests unitaires (sans dépendances)
  seed.js               recettes d'exemple
  sw.js                 hors ligne
  manifest.webmanifest  installation (icône, plein écran)
```

## Nouvelles fonctions (sans serveur)

- **Menu** : choisis les recettes du midi et du soir pour chaque jour, règle les portions, génère les courses de la semaine (une nouvelle génération met à jour les articles issus du plan).
- **Courses** : les ingrédients de même nom et unité compatible sont regroupés par rayon ; les quantités de poids/volume sont converties lorsque nécessaire. Vérifie les articles proposés sans quantité.
- **Mon frigo** : entre ce que tu as déjà et consulte les recettes les plus proches. La comparaison repose sur les noms, pas une vérification des stocks ni des quantités.
- **Mode cuisine** : étapes, ingrédients cochés et échéances des minuteurs sont restaurés au retour. Pour entendre une alarme au bon moment, laisse l’appli ouverte : les navigateurs peuvent suspendre les minuteurs en arrière-plan.
- **Partager depuis Android** : après installation et mise à jour de la PWA via un navigateur compatible, choisis Mes Recettes dans le menu Partager (texte ou lien). Relis le contenu dans l’onglet IA avant tout envoi. Un lien seul ne garantit pas la lecture du site ; copie le texte si nécessaire.
- **Sauvegarde v2** : recettes, photos locales, courses, menus, frigo et session de cuisine, sans clés API. L’import prévisualise les ajouts/doublons et fusionne par défaut. La restauration intégrale ou le remplacement par identifiant demandent une validation. Les fichiers v1 sont toujours acceptés ; n’importe quel contenu JSON ne constitue pas une recette valide.
- **IA** : chaque recette proposée est prévisualisée ; une correction approuvée conserve aussi une copie de la version précédente. Images importées limitées aux fichiers raster locaux (JPEG, PNG, GIF, WebP) encodés en data URL.
- Mises à jour hors ligne : en cours de cuisine ou d'édition, pas de rechargement forcé par la nouvelle version du service worker. Ferme et rouvre l’appli pour l’appliquer ; incrémenter CACHE dans sw.js lors des modifications d’assets précachés.

## Vérifications

```bash
npm test
node --check app.js && node --check sw.js
```

La CI exécute aussi un parcours Chromium mobile isolé. Pour le lancer localement si Python et Playwright sont disponibles :

```bash
python -m pip install playwright
python -m playwright install chromium
python test/smoke.py
```

Les recettes de démarrage (y compris les 44 anciennes fiches reprises dans artefact.js) sont publiques dans le dépôt ; les recettes ajoutées par la suite sont locales à ton navigateur, sauf export ou partage explicite.


## Mise à jour et récupération

Avant toute publication, suis la [procédure de sauvegarde et de récupération](docs/RECUPERATION.md). La CI vérifie la migration réelle v1 → v2 → récupération → v2 sur la même origine et le même profil navigateur. Ne republie jamais la v1 brute une fois la base migrée en v2.
