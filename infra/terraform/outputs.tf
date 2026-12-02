output "public_ip" {
  description = "IP pública reservada de la VM. Apunta el registro DNS del dominio aquí."
  value       = oci_core_public_ip.app.ip_address
}

output "ansible_inventory" {
  description = "Línea de inventario para infra/ansible/inventory.ini."
  value       = "app ansible_host=${oci_core_public_ip.app.ip_address} ansible_user=ubuntu"
}
