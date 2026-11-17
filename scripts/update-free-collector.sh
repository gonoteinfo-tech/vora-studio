#!/usr/bin/env sh
# Run from the repository after git pull. No tokens are printed or regenerated.
set -eu
cd "$(dirname "$0")/.."
test -f .env || { printf '%s\n' 'Arquivo .env não encontrado nesta instalação.'; exit 1; }
sh scripts/backup.sh
env_backup=".env.before-local-$(date -u +%Y%m%dT%H%M%SZ)"
cp -p .env "$env_backup"
chmod 600 "$env_backup"
python3 - <<'PY'
from pathlib import Path
import re
p=Path('.env')
lines=p.read_text().splitlines()
defaults={'WORKER_IO_CONCURRENCY':(3,1,6),'WORKER_DISCOVERY_CONCURRENCY':(1,1,4),'WORKER_PUBLISH_CONCURRENCY':(2,1,4)}
keys=set(defaults)|{'COLLECTOR_PROVIDER'}
found={}
for line in lines:
    match=re.match(r'^\s*(?:export\s+)?([A-Z_]+)\s*=(.*)$',line)
    if match and match[1] in keys: found[match[1]]=match[2].strip().strip('"\'')
values={'COLLECTOR_PROVIDER':'local'}
for key,(default,low,high) in defaults.items():
    value=found.get(key,'')
    if not value.isdigit() or not low <= int(value) <= high:
        value=str(default)
        print(f'{key}: usando o valor válido {default}.')
    values[key]=value
kept=[]
for line in lines:
    match=re.match(r'^\s*(?:export\s+)?([A-Z_]+)\s*=',line)
    if not match or match[1] not in keys: kept.append(line)
p.write_text('\n'.join(kept)+ '\n' + '\n'.join(f'{key}={value}' for key,value in values.items())+'\n')
p.chmod(0o600)
PY
docker compose --profile https config --quiet
docker compose build --pull api
docker compose --profile https up -d --no-build --force-recreate --wait --wait-timeout 180 api worker
docker compose exec -T worker gallery-dl --version
docker compose --profile https ps
printf '%s\n' 'Coletor local habilitado. Abra Configurações → Conexões → Coleta gratuita para importar a sessão do Instagram.'
