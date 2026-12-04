# Sala de Comandament · Protecció Civil

Aplicació web per veure en temps real la posició de tots els efectius desplegats, agrupats per unitats (binomis, equips, vehicles, punts fixos...).

- **Sala** (`/sala`): mapa en directe i panell d'unitats. Mostra estat, senyal, bateria i avisos de binomi separat o de senyal perdut. Si selecciones una persona, en veus el recorregut.
- **Unitats** (`/admin/unitats`): crear unitats i assignar-hi membres i cap. Els canvis arriben a la sala a l'instant.
- **Usuaris** (`/admin/usuaris`, només administradors): alta, baixa i rols dels usuaris.
- **App mòbil** (`/app`): els voluntaris inicien o finalitzen el servei i canvien l'estat de la seva unitat. També hi troben les instruccions de Traccar i OwnTracks.

## Arquitectura

| Peça | Tecnologia |
|---|---|
| Backend | FastAPI, SQLAlchemy 2 (async), Alembic, JWT, WebSocket |
| Base de dades | PostgreSQL 16 |
| Frontend | React 18, Vite, TypeScript, Leaflet (mapes ICGC / OSM) |
| Proxy / HTTPS | Caddy 2 (certificat Let's Encrypt automàtic) |
| Desplegament | Docker Compose |

```
Mòbil (web /app) ──HTTPS──┐
Traccar / OwnTracks ──────┤──► Caddy ──► FastAPI ──► PostgreSQL
Sala (navegador) ◄──WSS───┘                │
                           ◄── difusió en temps real (WebSocket)
```

### Rols
- **admin**: pot fer-ho tot, també gestionar usuaris.
- **operator** (operador de sala): veu el mapa, gestiona unitats i canvia estats.
- **volunteer**: només envia la seva posició i canvia l'estat de la seva unitat.

## Desplegament a producció (VPS)

Requisits: un VPS amb Docker i el plugin `docker compose`, i el domini (p. ex. `medieval.gavpc.cat`) apuntant amb un registre DNS **A** a la IP del servidor. Els ports 80 i 443 han d'estar oberts.

```bash
# 1. Copia el projecte al servidor
scp -r medieval.gavpc.cat usuari@servidor:/opt/
ssh usuari@servidor && cd /opt/medieval.gavpc.cat

# 2. Revisa el fitxer .env (DOMAIN, PUBLIC_BASE_URL, contrasenyes...)
nano .env

# 3. Arrenca-ho
docker compose up -d --build

# 4. Comprova-ho
docker compose ps
docker compose logs -f backend
```

En arrencar, el backend aplica **automàticament les migracions** (`alembic upgrade head`). Si la base de dades és buida, també crea l'administrador definit a `FIRST_ADMIN_USERNAME` / `FIRST_ADMIN_PASSWORD`. **Canvia aquesta contrasenya** el primer cop que entris (menú d'usuari → Canviar contrasenya).

> ⚠️ La geolocalització del navegador **només funciona amb HTTPS**. Caddy obté el certificat automàticament si el DNS apunta al servidor.

### Mode per defecte: darrere del proxy del servidor (Nginx + certbot)
Per defecte (`DOMAIN=:80`, `WEB_BIND=127.0.0.1:8082`), l'aplicació escolta només a `127.0.0.1:8082` i el proxy del servidor fa l'HTTPS. Tens la configuració d'Nginx a [`deploy/nginx-medieval.gavpc.cat.conf`](deploy/nginx-medieval.gavpc.cat.conf), amb el WebSocket `/api/ws` inclòs.

### Servidor dedicat (sense cap altre proxy)
Posa `DOMAIN=medieval.gavpc.cat` al `.env` i, a `docker-compose.yml`, publica els ports `"80:80"`, `"443:443"` i `"443:443/udp"` del servei `web`. Caddy obtindrà el certificat sol.

### Actualitzar
```bash
docker compose up -d --build     # les migracions noves s'apliquen soles
```

### Còpies de seguretat
```bash
# còpia
docker compose exec -T db pg_dump -U pcivil pcivil | gzip > backup_$(date +%F).sql.gz
# restauració
gunzip -c backup_XXXX.sql.gz | docker compose exec -T db psql -U pcivil pcivil
```

### Eines d'administració
```bash
# crear usuari des de la consola
docker compose exec backend python -m app.cli create-user --username jpuig --name "Joan Puig" --role volunteer
# restablir una contrasenya (p. ex. si l'admin l'ha oblidat)
docker compose exec backend python -m app.cli set-password --username admin
```

## Com envien la ubicació els voluntaris

### Opció A: web mòbil (sense instal·lar res)
1. Obrir `https://<domini>/app` al mòbil i iniciar sessió.
2. Prémer **INICIAR SERVEI** i acceptar el permís d'ubicació.
3. Recomanat: «Afegir a la pantalla d'inici» perquè funcioni com una app.

Envia la posició cada ~5 s i un batec cada 15 s, i manté la pantalla encesa. **Limitació:** si es bloqueja el mòbil o es canvia d'app, el navegador pot deixar d'enviar (sobretot a iOS). La sala ho mostra en taronja (senyal feble) i després en vermell (sense senyal).

### Opció B: Traccar Client (funciona en segon pla, recomanada per a serveis llargs)
1. Instal·lar **Traccar Client** (Android / iOS, gratuïta).
2. URL del servidor: `https://<domini>/api/ingest/osmand`
3. Identificador del dispositiu: el **token de seguiment** de l'usuari. El veu a `/app` → «Enviar la ubicació amb el mòbil bloquejat», i també l'admin en editar l'usuari.
4. Precisió alta, interval de 10 s. A iOS, permís d'ubicació «Sempre».

### Opció C: OwnTracks
Mode HTTP, URL `https://<domini>/api/ingest/owntracks?token=<token>`.

Quan arriba una posició des d'una app externa, la persona passa automàticament a «en servei». Si passa `AUTO_OFF_DUTY_MINUTES` minuts sense enviar res, passa a «fora de servei».

Des de la sala, el botó ✕ de cada persona (o «Treure del servei» al globus del mapa) la retira a l'instant. Mentre el seu mòbil continuï enviant sense parar, les posicions s'ignoren i no es desen (la sala ho indica: «retirat · el mòbil encara envia»). Es torna a activar:
- manualment, amb ↺ (marca «Mostrar personal fora de servei» per veure-la);
- automàticament, si el mòbil deixa d'enviar `DUTY_HOLD_RESUME_MINUTES` minuts (30 per defecte) i després torna a enviar (nou torn, l'endemà);
- si prem «Iniciar servei» a la web mòbil.

## Desenvolupament local

```bash
# Postgres de desenvolupament a localhost:5432
docker compose -f docker-compose.dev.yml up -d

# Backend (port 8010)
cd backend
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
printf "POSTGRES_HOST=localhost\nENVIRONMENT=development\n" > .env   # sobreescriu l'.env arrel
.venv/bin/alembic upgrade head
.venv/bin/uvicorn app.main:app --reload --port 8010
# Documentació de l'API (només en development): http://localhost:8010/api/docs

# Frontend (port 5173, fa de proxy de /api cap al backend)
cd frontend && npm install && npm run dev
```

### Migracions noves
Després de modificar `backend/app/models.py`:
```bash
cd backend
.venv/bin/alembic revision --autogenerate -m "descripció del canvi"
.venv/bin/alembic upgrade head
```

## Configuració (`.env`)

Totes les variables estan documentades a `.env.example`. Les més importants:

| Variable | Descripció |
|---|---|
| `DOMAIN` / `PUBLIC_BASE_URL` | Domini públic i URL completa |
| `SECRET_KEY` | Clau de signatura de sessions (llarga i aleatòria) |
| `POSTGRES_*` / `DATABASE_URL` | Connexió a PostgreSQL |
| `FIRST_ADMIN_*` | Administrador inicial |
| `STALE_AFTER_SECONDS` / `OFFLINE_AFTER_SECONDS` | Llindars de senyal feble i sense senyal |
| `UNIT_SEPARATION_WARNING_M` | Distància a partir de la qual avisa que un binomi està separat |
| `POSITION_RETENTION_DAYS` | Dies d'historial de posicions (privacitat / RGPD) |
| `MAP_DEFAULT_*` | Centre i zoom inicials del mapa |

## Notes operatives
- El backend s'executa amb **un sol worker**: la difusió en temps real es fa en memòria. Amb això n'hi ha prou per a centenars d'efectius.
- La sala es reconnecta sola si cau la connexió i ho avisa amb una franja vermella.
- L'historial de posicions s'esborra automàticament després de `POSITION_RETENTION_DAYS` dies. Recorda informar els voluntaris del tractament de les dades d'ubicació (RGPD).
