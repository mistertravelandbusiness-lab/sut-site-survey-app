#!/usr/bin/env bash
# Méthode du dépôt de référence (location-voitures-dz) :
# copie user-app/ vers android/app/src/main/assets/www et génère supabase-config.js
# pointant sur LE MÊME projet Supabase que https://ota-sut5g.lovable.app/ .
# La clé publishable est publique par design — jamais de clé privilégiée ici.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
URL="${SUPABASE_URL:-https://itievawlkonljeagaoca.supabase.co}"
ANON="${SUPABASE_ANON_KEY:-sb_publishable_EDIx29qfwJdZIgXMR_w9oQ_KYK1wXru}"

SRC="$ROOT/user-app"
DST="$ROOT/android/app/src/main/assets/www"
rm -rf "$DST"
mkdir -p "$DST"
cp -r "$SRC/." "$DST/"

cat > "$DST/supabase-config.js" <<CFG
/* Généré par android/prepare_assets.sh — clé publishable publique uniquement. */
window.__SUPABASE_URL  = "$URL";
window.__SUPABASE_ANON = "$ANON";
CFG

echo "app: assets OK ($(find "$DST" -type f | wc -l) fichiers, $(du -sh "$DST" | cut -f1))"
test -f "$DST/index.html"
test -f "$DST/js/app.js"
test -f "$DST/js/excel-core.js"
test -f "$DST/js/template-b64.js"
test -f "$DST/vendor/supabase.js"
test -f "$DST/vendor/jszip.min.js"
grep -q "itievawlkonljeagaoca" "$DST/supabase-config.js" || { echo "ERREUR: mauvais projet Supabase"; exit 1; }
