-- 002_user_role.sql
-- Adiciona perfil/papel (student | admin) na tabela users

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'student'
    CHECK (role IN ('student', 'admin'));
