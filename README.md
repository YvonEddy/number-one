# Number One

Gestion de stock hors ligne pour Windows et Android. Le PC tient le registre des entrées, sorties et comptages. Le téléphone capture les fiches et les transfère par Bluetooth.

Cette édition publique utilise une identité générique et un planning de démonstration fictif.

## Sécurité et sauvegardes

Le menu Paramètres de Windows permet de créer une copie .n1secure du registre et de ses photos. Number One dérive la clé à partir d’une phrase secrète avec scrypt et utilise AES-256-GCM pour chiffrer et vérifier l’intégrité de la copie. OneDrive est facultatif et dispose d’un mécanisme de sauvegarde chiffrée distinct.

Le registre actif, ses photos et les anciens fichiers .n1backup sont stockés en clair. Protégez le compte Windows et activez le chiffrement du lecteur si disponible. Conservez la phrase secrète séparément.

## Vérification

Avec Node.js 24, lancez depuis la racine du dépôt :

    node number-one/check.mjs
    node number-one/check-automatic-pc.cjs
    node number-one/check-sales-ui.cjs
    node number-one/check-review-and-planning.cjs

## Compilation sous Windows

Créez le dossier outputs à la racine. Les deux scripts PowerShell se trouvent dans number-one.

- Windows : placez Electron 45.8.1 pour Windows x64 dans work/windows-tools/electron. Exécutez npm ci --prefix work/ocr-tools, puis npm install --prefix work/ocr-tools/npm/package qrcode-terminal@0.12.0. Le script utilise le compilateur .NET Framework x64 et les fichiers WinMD. Lancez pwsh -File number-one/build-windows.ps1.
- Android : préparez sous work/android-tools un JDK 17 dans jdk-*, le SDK Android 35 dans platform/android-35, les outils Android 35 dans build/android-15, zxing-core-3.5.3.jar et l’AAR Tesseract4Android extraite dans tesseract4android (classes.jar et jni/). Lancez pwsh -File number-one/build.ps1. La clé Android créée par le script reste dans work/android-signing.

Les licences des composants OCR fournis sont dans number-one/assets/ocr.
