-- Exclusivamente dados sintéticos. Execute somente com --local.
INSERT OR IGNORE INTO workspace_clients (id,name,created_at,created_by,email,terrain_description,construction_progress) VALUES
('demo-01','Cliente Fictício 01','2026-12-01','admin_demo','cliente01@example.invalid','Terreno demonstrativo A',35),
('demo-02','Cliente Fictício 02','2026-12-01','admin_demo','cliente02@example.invalid','Terreno demonstrativo B',70);
INSERT OR IGNORE INTO team_profiles(username,role) VALUES ('projetista','projetista');
INSERT OR IGNORE INTO engineering_projects(id,client_id,title,briefing,responsible,created_at,status,due_date) VALUES
('demo-proj-01','demo-01','Residência demonstrativa','Projeto inteiramente fictício','projetista','2026-12-01','em_andamento','2026-12-20'),
('demo-proj-02','demo-02','Ampliação demonstrativa','Dados de aula','projetista','2026-12-01','solicitado','2026-12-30');
INSERT OR IGNORE INTO faturas(id,client_id,description,valor,vencimento,created_at,created_by) VALUES ('demo-fat-01','demo-01','Parcela simulada',150000,'2026-12-30','2026-12-01','admin_demo');
INSERT OR IGNORE INTO workspace_requirements(id,client_id,title,created_at) VALUES ('demo-req-01','demo-01','Planta fictícia','2026-12-01');
