# Despliegue en Oracle Cloud Infrastructure

Un solo servidor con Docker (ADR 0007): la aplicación, PostgreSQL y Caddy (TLS automático). Terraform crea la infraestructura y Ansible configura el servidor y despliega.

```
GitHub Actions ──(tag vX.Y.Z)──> Docker Hub ──(docker compose pull)──> VM en OCI
                                                                       ├─ caddy :80/:443
                                                                       ├─ app   :8080 (interno)
                                                                       └─ db    (sin puertos publicados)
```

## Requisitos

- Cuenta de OCI con una **clave API** (Perfil → Claves API) y el OCID del compartimento.
- Terraform ≥ 1.6, Ansible ≥ 2.16 y una clave SSH (`~/.ssh/id_ed25519.pub`).
- Un dominio con acceso a su DNS.
- Credenciales SMTP de **OCI Email Delivery** y un remitente aprobado.

## 1. Infraestructura (Terraform)

```bash
cd infra/terraform
cp terraform.tfvars.example terraform.tfvars   # OCIDs, región y tu IP en admin_cidr
terraform init
terraform plan
terraform apply
terraform output public_ip
```

Crea una VCN con subred pública, reglas de seguridad (SSH solo desde `admin_cidr`, 80 y 443 abiertos), una VM Ampere A1 (2 OCPU, 12 GB, compatible con el nivel gratuito) con Ubuntu 24.04 y una **IP pública reservada**.

## 2. DNS

Crea un registro `A` del dominio apuntando a `public_ip`. Caddy necesita que resuelva para obtener el certificado TLS.

## 3. Secretos (Ansible Vault)

```bash
cd infra/ansible
terraform -chdir=../terraform output -raw ansible_inventory   # pega la línea en inventory.ini (ver inventory.example.ini)
cp vault.example.yml group_vars/all/vault.yml
$EDITOR group_vars/all/vault.yml                              # contraseñas, JWT (≥ 32 caracteres), SMTP, Sentry
ansible-vault encrypt group_vars/all/vault.yml
$EDITOR group_vars/all/vars.yml                               # dominio, repositorio de Docker Hub, región SMTP
```

Genera secretos fuertes con `openssl rand -base64 48`. El playbook se niega a desplegar si algún secreto sigue con el valor de ejemplo. `inventory.ini` y `vault.yml` están en `.gitignore`.

## 4. Primer despliegue

```bash
ansible-playbook site.yml --ask-vault-pass
```

Instala actualizaciones automáticas de seguridad, fail2ban y Docker; abre 80/443 en iptables (las imágenes de OCI las bloquean); copia `deploy/` a `/opt/speed-breaker`; escribe el `.env` con permisos `600`; levanta el stack y espera a que la app esté `healthy`; programa la copia de seguridad diaria.

Comprueba: `curl https://<dominio>/health` → `{"status":"ok"}` y `https://<dominio>/docs`.

## 5. Publicar una versión

1. Rama `release/X.Y.Z` desde `develop`, merge a `main` y tag `vX.Y.Z` (ver CONTRIBUTING.md).
2. El tag dispara el CI, que publica `DOCKERHUB_REPO:X.Y.Z` (API) y `DOCKERHUB_REPO-web:X.Y.Z` (interfaz web, ADR 0014), amd64 y arm64, en Docker Hub. Caddy envía `/api/*`, `/docs*`, `/health` y `/ready` a la API y el resto a la web; `APP_BASE_URL` es el dominio público.
3. Despliega esa versión:

```bash
ansible-playbook site.yml --ask-vault-pass --tags deploy -e app_version=X.Y.Z
```

Las migraciones se aplican solas al arrancar la nueva versión.

**Volver atrás:** despliega la versión anterior con el mismo comando. Si la versión nueva añadió migraciones incompatibles, restaura antes la copia de seguridad.

## Copias de seguridad

- Diarias a las 03:15 UTC en `/var/backups/speed-breaker/`, comprimidas y con permisos `600`. Se conservan 14 días.
- **Pendiente:** copiarlas fuera del servidor (por ejemplo, OCI Object Storage). Una copia en el mismo disco no protege de perder la VM.

Restaurar:

```bash
gunzip -c /var/backups/speed-breaker/speed_breaker-<fecha>.sql.gz \
  | docker compose -f /opt/speed-breaker/docker-compose.prod.yml exec -T db psql -U speed -d speed_breaker
```

## Operación

| Tarea | Comando (en el servidor, en `/opt/speed-breaker`) |
|---|---|
| Estado | `docker compose -f docker-compose.prod.yml ps` |
| Logs de la app | `docker compose -f docker-compose.prod.yml logs -f app` |
| Reiniciar la app | `docker compose -f docker-compose.prod.yml restart app` |
| Copia manual | `/usr/local/bin/speed-breaker-backup` |
