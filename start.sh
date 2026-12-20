#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BACKEND_DIR="$ROOT_DIR/backend"

HOST="${HOST:-0.0.0.0}"
PORT="${PORT:-8500}"
RELOAD="${RELOAD:-1}"
SKIP_PULL="${SKIP_PULL:-0}"

for arg in "$@"; do
  case "$arg" in
    --no-pull)
      SKIP_PULL=1
      ;;
    --no-reload)
      RELOAD=0
      ;;
    --help|-h)
      cat <<EOF
Uso: ./start.sh [opciones]

Opciones:
  --no-pull     Omite git pull antes de iniciar
  --no-reload   Inicia uvicorn sin --reload

Variables de entorno:
  HOST=0.0.0.0  Host de escucha (default: 0.0.0.0)
  PORT=8000     Puerto de escucha (default: 8000)
  RELOAD=1      Activa --reload (1=si, 0=no)
  SKIP_PULL=0   Omite git pull (1=si, 0=no)
EOF
      exit 0
      ;;
    *)
      echo "Opción desconocida: $arg (usa --help para ver las opciones)" >&2
      exit 1
      ;;
  esac
done

# 1. Actualizar el repositorio si corresponde
if [[ "$SKIP_PULL" != "1" ]] && command -v git >/dev/null 2>&1 && git -C "$ROOT_DIR" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  if git -C "$ROOT_DIR" remote get-url origin >/dev/null 2>&1; then
    echo "Actualizando repositorio (git pull --ff-only)..."
    if ! git -C "$ROOT_DIR" pull --ff-only; then
      echo "Aviso: no se pudo hacer git pull --ff-only (puede haber cambios locales o sin conexión). Se continúa con la versión actual." >&2
    fi
  fi
fi

cd "$BACKEND_DIR"

# 2. Detectar Python
if command -v python3 >/dev/null 2>&1; then
  PYTHON_BIN="python3"
elif command -v python >/dev/null 2>&1; then
  PYTHON_BIN="python"
else
  echo "Error: no se encontró python3 ni python en el PATH." >&2
  exit 1
fi

# 3. Crear entorno virtual si no existe
if [[ ! -d ".venv" ]]; then
  echo "Creando entorno virtual en backend/.venv..."
  "$PYTHON_BIN" -m venv .venv
fi

# 4. Activar entorno virtual (Linux/macOS/WSL y Git Bash en Windows)
if [[ -f ".venv/bin/activate" ]]; then
  # shellcheck disable=SC1091
  source ".venv/bin/activate"
elif [[ -f ".venv/Scripts/activate" ]]; then
  # shellcheck disable=SC1091
  source ".venv/Scripts/activate"
else
  echo "Error: no se encontró el script de activación en backend/.venv." >&2
  exit 1
fi

# 5. Instalar/actualizar dependencias
echo "Instalando dependencias..."
python -m pip install -r requirements.txt

# 6. Levantar el servidor
UVICORN_ARGS=(app.main:app --host "$HOST" --port "$PORT")
if [[ "$RELOAD" == "1" ]]; then
  UVICORN_ARGS+=(--reload)
fi

echo "Levantando backend en http://${HOST}:${PORT} (health: /api/health, ws: /ws)..."
exec python -m uvicorn "${UVICORN_ARGS[@]}"
