# ADR 0007: Despliegue en un solo servidor con Docker en OCI

Estado: aceptado

## Contexto
Speed-Breaker es un monolito. El primer despliegue va a Oracle Cloud Infrastructure (OCI) y debe ser simple de operar por una sola persona.

## Decisión
- **Un solo servidor** (VM de OCI) con Docker Compose: la aplicación, PostgreSQL y un proxy inverso (Caddy) que termina TLS con certificados automáticos.
- **Imágenes en Docker Hub.** El CI publica la imagen de la app al crear un tag de release (`vX.Y.Z`). El nombre del repositorio de imágenes es configurable (`DOCKERHUB_REPO`).
- **Terraform** aprovisiona la red (VCN, subred, reglas de seguridad) y la VM en OCI.
- **Ansible** configura el servidor (Docker, firewall, usuario de despliegue), escribe los secretos en un `.env` con permisos restringidos y ejecuta `docker compose pull && up -d`.
- **Estado compartido:** con una sola instancia, el estado en memoria es aceptable (por ejemplo, el rate limiting). PostgreSQL sigue siendo el único almacén persistente: sin Redis.
- **Backups:** volcado periódico de PostgreSQL (`pg_dump`) fuera del servidor. Detalle en la rama de infraestructura.

## Consecuencias
- Despliegue y operación simples, coste bajo.
- Sin alta disponibilidad: un fallo del servidor implica caída hasta restaurar. Aceptable para la primera versión.
- Si se necesitan varias instancias, el rate limiting en memoria y la purga en proceso deben revisarse (pasarían a PostgreSQL).
- La imagen debe construirse para la arquitectura de la VM (x86_64 o ARM Ampere). El CI construye ambas.
