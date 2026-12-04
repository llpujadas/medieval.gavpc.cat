# Escut i imatges pròpies

Copia aquí l'escut (PNG, SVG o JPG, preferiblement amb fons transparent) i indica'n la ruta al `.env`:

```
APP_LOGO=/branding/escut-pc-vic.png
```

Aquesta carpeta es munta directament al contenidor web: per canviar l'escut només cal substituir el fitxer
(i, si canvies el nom, actualitzar `APP_LOGO` i fer `docker compose up -d backend`).
Els fitxers d'aquesta carpeta no es pugen a git (excepte aquest README).
