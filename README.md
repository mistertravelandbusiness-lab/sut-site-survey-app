# SUT Site Survey — Application terrain + APK Android (v3.0)

Application complète de rapports terrain **OTA · SUT — Site Survey**, construite comme les pages rapport 1 et rapport 2 du site **[https://ota-sut5g.lovable.app/](https://ota-sut5g.lovable.app/)**, avec la méthode de **boutons, thèmes, animations et de construction APK** du dépôt de référence (`location-voitures-dz`, consulté uniquement en lecture seule — aucune modification apportée à ce dépôt).

## Téléchargement de l'APK installable

Voir l'onglet **Releases** du dépôt (dernière release `v3.0-apk-…`) :
- **`SUT-Survey-OTA.apk`** → l'APK **release signé** à installer sur Android (minSdk 24 / Android 7.0+).
- `CHECKSUMS.sha256` → empreintes SHA-256 des fichiers.
- `SIGNING.txt` → empreinte du certificat de signature release (persistant via secrets GitHub Actions : les mises à jour s'installent par-dessus l'ancienne version sans conflit de signature).

> Identifiant d'application Android : `app.sut.survey.ota` (s'installe même si une ancienne version d'un autre projet est présente).

## Synchronisation avec `ota-sut5g.lovable.app` (mêmes comptes, mêmes rapports)

Contrairement aux anciens builds qui pointaient vers un autre projet Supabase, cette version se connecte à **la même base que le site de référence** :
- URL : `https://itievawlkonljeagaoca.supabase.co`
- Clé publique : `sb_publishable_EDIx29qfwJdZIgXMR_w9oQ_KYK1wXru` (publishable uniquement — jamais de clé privilégiée)
- Email interne de connexion : `<nom_utilisateur_minuscule>@sut-survey.app` (identique à `bi()` du site Lovable), `user_metadata.username` conservé
- Table PostgreSQL : `public.surveys` (`user_id`, `locality_id`, `data`, `photos`, `updated_at`)
- Bucket privé : `survey-photos` (`<user_id>/<survey_id>/<emplacement>-<horodatage>.jpg`, URLs signées / téléchargement cache local)

Isolation vérifiée en conditions réelles : RLS PostgreSQL sur `surveys` et RLS Storage sur `survey-photos` empêchent un collègue de lire, modifier ou téléverser dans l'espace d'un autre. Le stockage local IndexedDB est également compartimenté par `user_id`.

## Fonctionnalités demandées

1. **Page 1 — Fiche du site** : Page de garde (Locality ID + autocomplete sur les 1 600 localités officielles + remplissage des cases vides, représentants sous-traitant / Huawei, date) et Informations générales (13 champs, bouton GPS « Ma position »).
2. **Page 2 — Terrain & photos** : Terrain & accès (15 champs), Réseau (5 champs), puis 29 emplacements photos en 7 groupes.
3. **Toutes les cases vides + suggestions** : à la création, `data: {}` et `locality_id: ""`. Les valeurs d'origine (`example` / `options`), des suggestions métier et l'historique personnel du technicien apparaissent en pastilles cliquables (`✨` pour l'historique).
4. **Photos actuelles = EXEMPLE** : les images disponibles sont affichées grisées avec badge et filigrane `EXEMPLE` ; elles ne sont **jamais** sauvegardées dans `photos` et **jamais** exportées. Elles disparaissent dès que vous prenez/importez votre propre photo pour cet emplacement.
5. **Galerie + Appareil photo autorisés et accessibles** :
   - Deux boutons dédiés par emplacement : `📷 Appareil photo` (`capture="environment"`) et `🖼️ Galerie` (import simple ou multi-sélection).
   - Dans l'APK : sélecteur natif combinant caméra et galerie (`EXTRA_INITIAL_INTENTS`), URI MediaStore `content://` (`createCameraOutputUri`), permissions `CAMERA`, `READ_MEDIA_IMAGES` / `READ_EXTERNAL_STORAGE`, GPS demandées au premier lancement et gérées dans `WebChromeClient`.
   - Compression 1600 px + bandeau azimut / GPS / date incrusté ; mode capture guidée séquentielle (boussole + HUD GPS) ; annotation (stylo, flèche, cadre, couleurs).
6. **Nom du fichier exporté = Locality ID** : `<LocalityID>.xlsx` (ex. `Lot n°116_2033.xlsx`), généré depuis le modèle officiel `sut-template.xlsx` (feuille `FACE PAGE` + feuille `Report` + ancres exactes des photos, insertion `<drawing>` conforme au schéma OOXML pour zéro avertissement Excel).
   - Dans l'APK : enregistré directement dans **`Téléchargements/SUT Site Survey/`** via MediaStore + bouton `📤` pour partager (WhatsApp, Gmail…) via `ShareProvider`.
   - Hors-ligne : le modèle Excel est embarqué en base64 et les photos réelles sont en cache local ; tout s'exporte sans Internet et se synchronise au retour du réseau.
7. **Boutons, thèmes et animations (méthode `location-voitures-dz`)** : variables CSS `:root` (`--bg:#060b18`, `--card:#101b3d`, `--acc:#f59e0b`…), fond à dégradés radiaux fixes, boutons 3D à dégradé avec enfoncement au clic (`.btn`, `.btn-green`, `.btn-blue`, `.btn-red`, `.btn-ghost`), animations `cardIn`, `pageIn`, `modalIn`, `kenburns`, toast glissant, écran splash dégradé fondu, barre basse `.bottomnav` avec flou, sélecteur de thèmes (sombre nuit / violet / clair).

## Construction de l'APK (pipeline CI)

Workflow `.github/workflows/build-apk.yml` :
1. `smoke` : `node --check` sur tous les JS, vérification HTTP 200 des assets, contrôle absence de clé privilégiée, `tests/export-test.cjs` et `tests/ui-smoke.cjs` (jsdom).
2. `build` : JDK 17 (temurin) + Android SDK 35 / build-tools 35.0.0 + Gradle 8.7, `bash android/prepare_assets.sh`, keystore depuis secrets GitHub (`KEYSTORE_BASE64`, `KEYSTORE_PASSWORD`, `KEY_ALIAS`, `KEY_PASSWORD`) ou fallback CI, `gradle --project-dir android :app:assembleDebug :app:assembleRelease`.
3. Vérifications bloquantes : `aapt2 dump badging`, contenu ZIP (`assets/www/index.html`, `classes.dex`), **présence de `itievawlkonljeagaoca` dans `assets/www/supabase-config.js` à l'intérieur de l'APK**, `apksigner verify`.
4. Publication automatique sur **GitHub Releases** (`v3.0-apk-<run_number>`) + artefact Actions.

Compilation manuelle (JDK 17 + SDK 35 + Gradle 8.7) :
```bash
bash android/prepare_assets.sh
gradle --project-dir android :app:assembleRelease
# APK : android/app/build/outputs/apk/release/app-release.apk
```

Tests locaux :
```bash
npm install --prefix /tmp/sut-test jszip@3.10.1 jsdom@22
NODE_PATH=/tmp/sut-test/node_modules node tests/export-test.cjs
NODE_PATH=/tmp/sut-test/node_modules node tests/ui-smoke.cjs
```
