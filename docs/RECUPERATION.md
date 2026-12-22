# Mise en production et récupération de Mes Recettes

## Avant la mise à jour

1. Sur le même téléphone et dans la même application installée, ouvre **Réglages → Exporter tout (.json)**. Garde ce fichier dans un dossier de sauvegarde (par exemple Téléchargements ou Drive). L'export v1 contient les recettes et leurs photos, pas les courses : la migration ci-dessous vise précisément à préserver aussi les courses en place.
2. Ferme les autres fenêtres Mes Recettes. La nouvelle version peut rester en attente pendant que l'ancienne app est ouverte ; ferme complètement l'application installée puis rouvre-la au même URL.
3. Ne désinstalle pas la PWA, ne vide ni données de navigation ni IndexedDB, et ne restaure pas systématiquement le JSON : les données sont sur le téléphone. Si tout est visible, ne change rien.

La publication comporte un test obligatoire à blanc, avec l'ancienne production exacte (commit `963f50b17859b96b08584e93b5c365e8453d3cf5`), la v2, un build compatible de récupération et à nouveau la v2, sur le même profil Chromium et la même origine. Le test utilise une recette/photo/article coché synthétiques et vérifie aussi le menu, le frigo, la cuisine en cours et les caches. Il n'accède à aucune donnée personnelle de production. Une erreur empêche la publication.

## Si un retour temporaire est absolument nécessaire

**Ne republie pas le commit v1 brut.** Il ouvre IndexedDB à la version 1. Après l'ouverture en v2, cela provoque une `VersionError` au lieu d'afficher les données. Ne baisse pas la version de la base et ne l'efface pas.

Sur GitHub, après publication de la v2 et seulement si un problème le justifie :

1. Ouvre **Actions → Publier Mes Recettes (production uniquement) → Run workflow**.
2. Sélectionne la branche par défaut actuelle du dépôt, puis la valeur `recovery` pour `release_mode`.
3. Saisis exactement `RECETTES-RECOVERY` dans le champ `confirmation` ; lance le workflow. Il reconstruit l'ancienne interface à partir de la production v1, utilise les modules de stockage/sécurité compatibles IndexedDB v2, lance les mêmes tests et ne publie que s'ils réussissent.
4. Sur le téléphone, conserve la même icône/application et le même URL. Ferme les autres fenêtres et rouvre l'application (il peut falloir une nouvelle fermeture/réouverture pour activer le service worker). Le bandeau **Mode récupération** confirme le bon build.
5. Les recettes personnalisées et photos, les courses cochées, ainsi que les données du menu, du frigo et de la cuisine en cours sont conservées. Les trois derniers écrans v2 ne sont pas affichés dans l'ancienne interface. Les réglages de récupération permettent une **sauvegarde complète v2** et une fusion de fichiers, sans bouton d'effacement total ; l'IA est limitée au copier-coller.

La récupération est une opération manuelle volontaire, jamais déclenchée par le simple push d'une branche de travail. Elle n'est pas une réinitialisation de la base.

## Retour à l'interface v2

Lance le même workflow depuis la branche par défaut avec `release_mode=current` (sans confirmation de récupération). Attends que les tests et la publication soient terminés. Ferme puis rouvre l'application au même URL. Les écrans Menu, Frigo et reprise de cuisson sont de retour avec leurs données. Le cache du build de secours est remplacé par le cache v2, sans toucher aux autres applications de la même origine.

Le build de récupération est lié au schéma IndexedDB v2. Si une version ultérieure modifie ce schéma ou le numéro de cache du service worker, mets à jour le build et le test de migration avant toute publication.
