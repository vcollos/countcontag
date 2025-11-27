# Entregável Administrativo – ans-dashboard

Documento preparado para acompanhamento executivo e contratual do projeto ans-dashboard (Painel DIOPS/RN 518). Foco em escopo, entregas, responsabilidades e status.

## 1. Escopo e objetivos
- Disponibilizar um dashboard interativo para indicadores DIOPS/RN 518, com dados calculados diretamente no PostgreSQL e exibidos em frontend Vite/React.
- Garantir rastreabilidade dos números desde as fontes ANS (CSV/Parquet) até as visualizações, via camadas bronze → prata → ouro e views materializadas.
- Suportar filtros por operadora, porte, modalidade, período e comparações com pares.
- Fornecer base para evolução futura: controle de acesso, hardening do backend e automação de ingestão mensal.

## 2. Entregas realizadas
- **Arquitetura e planejamento**: desenho das camadas de dados, mapeamento das normas (RN 518, 472, 574, 630) e dicionário de métricas.
- **Pipelines de dados**: scripts de ingestão ANS, saneamento (bronze), normalização (prata) e consolidação de indicadores (ouro), com materialized view para performance.
- **Frontend e UX**: dashboard responsivo com filtros avançados, cards de KPI, ranking, séries históricas e tabelas detalhadas.
- **Backend**: API Express para consultas ao Postgres e exportação CSV; scripts de operação (start/service) e materialização de métricas.
- **Validação**: reconciliação com números oficiais ANS, testes de consultas e registro de diferenças.
- **Relatórios**: diagnóstico técnico, documentação funcional e relatório de horas (227h).

## 3. Volume de trabalho e valores
- Horas executadas: **227h** (planejamento, reuniões, desenvolvimento e validação).
- Valor hora: **R$150,00**.
- Total executado: **R$34.050,00**.
- Próximo bloco estimado: **200h** (planejado para evolução com segurança, automação e governança).

## 4. Responsabilidades e papéis
- **Squad de dados/engenharia**: ingestão ANS, modelagem bronze/prata/ouro, materialized views e scripts de operação.
- **Frontend/UX**: manutenção do dashboard, filtros e visualizações.
- **Cliente (Uniodontos/ANS)**: prover acesso seguro ao Postgres, validar números regulatórios, priorizar KPIs e aprovar releases.
- **Stakeholders TI/Segurança**: definir hospedagem, credenciais, firewall/VPN e políticas de acesso ao endpoint de dados.

## 5. Status atual
- Dashboard funcional em ambiente de desenvolvimento (`npm run dev`), consumindo Postgres com views pré-calculadas.
- Documentação técnica e de uso atualizada em `documentacao/*.md` e README.
- Identificados riscos de segurança/operacionais (ver diagnóstico) a endereçar na próxima fase.

## 6. Riscos e pendências principais
- **Segurança do endpoint de dados**: `/api/query` ainda aceita SQL livre; precisa ser substituído por endpoints específicos com autenticação.
- **Segredos e credenciais**: chaves e DSNs devem ser externalizados e rotacionados.
- **Hospedagem**: falta fluxo de build/serve para produção (hoje roda em modo dev); necessário endurecer backend e servir frontend estático.
- **Upload de base**: card de upload não opera em modo Postgres; decidir remover/ocultar ou implementar endpoint seguro.
- **Dados sensíveis em `public/`**: mover datasets completos para storage privado/seguro.

## 7. Próximos passos (200h planejados)
- Implantar arquitetura multi-tenant (ANS + Uniodontos), com ingestão mensal automatizada e versionamento de datasets.
- Hardening do backend: APIs específicas, autenticação/autorização, firewall/VPN e observabilidade.
- Governança e auditoria: trilhas de acesso, validação de divergências com números oficiais e alertas.
- Pipeline de deploy: build + servir `dist/` via web server, API endurecida em PM2/systemd, playbook de operação.
- Decisão sobre assistente regulatório (ChatGPT): ativar com controles de uso ou desabilitar/documentar.

## 8. Aceite e comunicação
- Aceite parcial: funcionalidades atuais do dashboard e dados servidos via Postgres com views materializadas.
- Pendências de segurança e operação listadas na seção 6.
- Comunicação: checkpoints quinzenais com diretoria/BI, envolvimento de TI/Segurança para acesso e deploy.

---
Este documento é um entregável administrativo do projeto, para uso em cobrança, governança e acompanhamento executivo.
