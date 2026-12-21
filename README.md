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
- **Menu de la semaine** à partir de tes recettes.

### 🤖 Quelle IA ?

Dans **Réglages → Mon IA** :

| Mode | Clé ? | Pour qui |
|---|---|---|
| **Copier-coller** (par défaut) | Non | Marche avec *toutes* les IA (ChatGPT, Claude, Gemini, Le Chat, Copilot…), même gratuites : l'appli prépare le message, tu le colles dans ton IA, tu recolles la réponse. |
| **Claude** (Anthropic) | Oui | Clé sur console.anthropic.com |
| **Gemini** (Google) | Oui | Clé gratuite sur aistudio.google.com |
| **Compatible OpenAI** | Oui | ChatGPT/OpenAI, Mistral, OpenRouter (des centaines de modèles), Groq, DeepSeek, Ollama/LM Studio en local, ou n'importe quel service compatible. |

La clé reste **uniquement sur ton appareil** et n'est envoyée qu'au service choisi.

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

- **GitHub Pages** : le workflow `.github/workflows/pages.yml` publie l'appli à chaque modification.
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
  seed.js               recettes d'exemple
  sw.js                 hors ligne
  manifest.webmanifest  installation (icône, plein écran)
```
