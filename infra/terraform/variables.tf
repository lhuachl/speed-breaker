# Autenticación con la API de OCI (clave API del usuario).
variable "tenancy_ocid" {
  description = "OCID del tenancy."
  type        = string
}

variable "user_ocid" {
  description = "OCID del usuario con la clave API."
  type        = string
}

variable "fingerprint" {
  description = "Huella de la clave API."
  type        = string
}

variable "private_key_path" {
  description = "Ruta local a la clave privada de la API de OCI."
  type        = string
}

variable "region" {
  description = "Región de OCI, por ejemplo eu-madrid-1."
  type        = string
}

variable "compartment_ocid" {
  description = "Compartimento donde se crean los recursos."
  type        = string
}

# Acceso.
variable "ssh_public_key_path" {
  description = "Clave pública SSH autorizada en la VM (la usa Ansible)."
  type        = string
  default     = "~/.ssh/id_ed25519.pub"
}

variable "admin_cidr" {
  description = "Rango desde el que se permite SSH, por ejemplo 203.0.113.7/32."
  type        = string

  validation {
    condition     = can(cidrhost(var.admin_cidr, 0)) && var.admin_cidr != "0.0.0.0/0"
    error_message = "admin_cidr debe ser un CIDR válido y no puede abrir SSH a todo internet."
  }
}

# VM. Los valores por defecto caben en el nivel gratuito de OCI (Ampere A1).
variable "instance_shape" {
  description = "Forma de la VM."
  type        = string
  default     = "VM.Standard.A1.Flex"
}

variable "instance_ocpus" {
  description = "OCPUs de la VM."
  type        = number
  default     = 2
}

variable "instance_memory_gbs" {
  description = "Memoria de la VM en GB."
  type        = number
  default     = 12
}

variable "boot_volume_gbs" {
  description = "Tamaño del disco de arranque en GB (datos de PostgreSQL incluidos)."
  type        = number
  default     = 100
}

variable "ubuntu_version" {
  description = "Versión de Ubuntu de la imagen."
  type        = string
  default     = "24.04"
}

variable "availability_domain_index" {
  description = "Dominio de disponibilidad (0, 1 o 2 según la región)."
  type        = number
  default     = 0
}
