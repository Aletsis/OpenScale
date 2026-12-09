-- OpenScale Schema v8 (0008_network_params_profile.sql)
-- Añade los parámetros de red serializados al perfil de configuración.

ALTER TABLE scale_config_profiles ADD COLUMN network_params_json TEXT;
