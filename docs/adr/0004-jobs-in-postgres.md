# ADR 0004: Cola de trabajos en PostgreSQL

Estado: aceptado

## Contexto
Las simulaciones pueden tardar y deben ejecutarse fuera de la petición HTTP. Hace falta una cola.

## Decisión
Cola en PostgreSQL con `SELECT ... FOR UPDATE SKIP LOCKED`, en `infrastructure/jobs`. Sin Redis en el MVP.

## Consecuencias
- Los jobs se encolan en la misma transacción que el cambio de dominio que los origina.
- Escalado limitado a la capacidad de una base. Si se necesita más, se introduce un broker detrás del mismo puerto.
