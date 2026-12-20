# Tutti Frutti Online

Juego web de **Tutti Frutti** con estética minimalista de hoja de cuaderno y trazos a lápiz, salas online (públicas y privadas por código) y preferencias/historial guardados localmente en el navegador sin necesidad de cuentas.

## Estructura del proyecto

- `backend/` — Servidor ligero en **Python (FastAPI + WebSockets)** para gestionar salas privadas por código, búsqueda online (matchmaking público), rondas por letra, validación y puntaje en tiempo real.
- `frontend/` — Cliente en **TypeScript (sin frameworks pesados)** compilado con Vite a un único `dist/index.html` estático y ligero que se puede abrir directamente en el navegador sin necesitar servidor de frontend.

---

## 1. Levantar el backend (Python)

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

El servidor quedará disponible en `http://localhost:8000` (WebSocket en `ws://localhost:8000/ws` y chequeo en `GET /api/health`).

### Correr los tests del backend

```powershell
cd backend
.\.venv\Scripts\pytest.exe -v
```

---

## 2. Frontend (TypeScript → HTML estático ligero)

```powershell
cd frontend
npm install
```

### Modo desarrollo (recarga en vivo)

```powershell
npm run dev
```

### Compilar a un único HTML sin servidor

```powershell
npm run build
```

Esto genera `frontend/dist/index.html`, un archivo autocontenido que podés abrir directamente con doble clic en el navegador (o subir a cualquier hosting estático) y conectarlo al backend desde el botón **Servidor** de la pantalla principal.

---

## Qué incluye esta primera versión

- **Pantalla principal minimalista**: nombre del jugador guardado en `localStorage`, botón de **Búsqueda Online** y bloque de **Sala Privada** (crear sala o entrar con código de 5 caracteres).
- **Sala de espera**: lista de jugadores, botón para copiar el código y configuración de reglas por el anfitrión (cantidad de letras/filas, tiempo por ronda y columnas personalizables).
- **Hoja de juego estilo lápiz**: cada fila es una letra jugada; las filas anteriores quedan visibles en la hoja con sus puntajes (`+10` palabra única, `+5` repetida, `0` vacía o inválida) y la fila actual se escribe directo sobre la tabla.
- **¡BASTA! y revisión colaborativa**: al completar todas las columnas con palabras válidas de la letra sorteada se puede cantar `¡BASTA!`, y en la revisión de ronda cualquier jugador puede hacer clic para **tachar** palabras dudosas con recálculo en vivo.
- **Historial local**: guarda automáticamente las partidas terminadas en el navegador sin sistema de usuarios.
