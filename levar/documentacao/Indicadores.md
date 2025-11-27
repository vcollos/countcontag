ARQUITETURA ESCALÁVEL DE INDICADORES – PLANEJAMENTO COMPLETO

Este documento serve como lousa para modelar toda a migração do modelo atual (indicadores por coluna) para o novo modelo escalável (indicadores por linha). Está estruturado como um prompt de planejamento técnico para uso no ChatGPT 5.1-Codex-Max.

⸻

1. OBJETIVO

Migrar do modelo atual com dezenas/centenas de colunas de indicadores para um modelo dimensionado, relacional, escalável e versionável, baseado em fatos por linha.

O foco é permitir:
	•	ilimitados indicadores;
	•	versionamento de fórmulas;
	•	novos indicadores sem alterar schema;
	•	recálculo incremental;
	•	comparações entre operadoras;
	•	consistência para dashboards e admin.

⸻

2. MODELO CONCEITUAL (STAR SCHEMA)

2.1 Dimensões
	•	dim_operadora
	•	dim_tempo
	•	dim_indicador
	•	dim_conta_contabil (opcional para auditoria)

2.2 Fato principal
	•	fact_indicador_valor
	•	indicador_id
	•	operadora_id
	•	tempo_id
	•	valor
	•	versao_regra
	•	calculado_em

2.3 Tabela de regras dos indicadores
	•	indicador_regra
	•	indicador_id
	•	versao_regra
	•	expressao_sql
	•	valido_desde / valido_ate

⸻

3. SCHEMA SQL (MODELO FINAL)

CREATE TABLE dim_indicador (
  indicador_id     BIGSERIAL PRIMARY KEY,
  codigo           TEXT UNIQUE,
  nome             TEXT,
  unidade          TEXT,
  categoria        TEXT,
  ativo            BOOLEAN DEFAULT TRUE
);

CREATE TABLE indicador_regra (
  regra_id      BIGSERIAL PRIMARY KEY,
  indicador_id  BIGINT NOT NULL REFERENCES dim_indicador(indicador_id),
  versao_regra  INTEGER NOT NULL,
  expressao_sql TEXT NOT NULL,
  valido_desde  DATE,
  valido_ate    DATE
);

CREATE TABLE fact_indicador_valor (
  indicador_valor_id  BIGSERIAL PRIMARY KEY,
  indicador_id        BIGINT NOT NULL REFERENCES dim_indicador(indicador_id),
  operadora_id        BIGINT NOT NULL REFERENCES dim_operadora(operadora_id),
  tempo_id            BIGINT NOT NULL REFERENCES dim_tempo(tempo_id),
  valor               NUMERIC(18,6),
  versao_regra        INTEGER NOT NULL,
  calculado_em        TIMESTAMP NOT NULL DEFAULT now(),
  UNIQUE (indicador_id, operadora_id, tempo_id, versao_regra)
);


⸻

4. FLUXO DE CÁLCULO (ETL / ELT)

4.1 Preparação
	1.	Criar indicadores em dim_indicador.
	2.	Registrar fórmula SQL em indicador_regra.
	3.	Garantir staging unificada em fact_saldo_contabil.

4.2 Execução do cálculo

Para cada indicador:

INSERT INTO fact_indicador_valor (
  indicador_id, operadora_id, tempo_id, valor, versao_regra
)
SELECT 
  i.indicador_id,
  o.operadora_id,
  t.tempo_id,
  (AQUI_VAI_A_EXPRESSAO_SQL),
  r.versao_regra
FROM indicador_regra r
JOIN dim_indicador i ON i.indicador_id = r.indicador_id
CROSS JOIN dim_operadora o
JOIN dim_tempo t ON ...
WHERE r.valido_ate IS NULL; -- ou intervalo

4.3 Recálculo incremental
	•	Job marca períodos “pendentes”.
	•	ETL recalcula somente estes.
	•	Versões antigas são preservadas via versao_regra.

⸻

5. MIGRAÇÃO DO MODELO ATUAL

5.1 Origem (indicadores como colunas)

Tabela: indicadores_metricas.

5.2 Processo de migração

Para cada coluna da view:

INSERT INTO fact_indicador_valor (
  indicador_id, operadora_id, tempo_id, valor, versao_regra
)
SELECT
  <id_indicador>,
  o.operadora_id,
  t.tempo_id,
  m.<coluna>,
  1
FROM indicadores_metricas m
JOIN dim_operadora o USING (reg_ans)
JOIN dim_tempo t USING (ano, trimestre);

5.3 Após migração
	•	indicadores_metricas vira staging.
	•	Dashboard passa a consumir fact_indicador_valor.
	•	Admin passa a manter dim_indicador + indicador_regra.

⸻

6. DESENHO DO NOVO ADMIN

6.1 Módulo: Indicadores
	•	CRUD completo de indicadores
	•	CRUD de regras
	•	Validação de fórmula (executar em 1 operadora / 1 período)
	•	Publicar nova versão

6.2 Módulo: Pipeline Contábil
	•	Status da materialização
	•	Reprocessar período
	•	Recalcular indicadores
	•	Monitor de erros

6.3 Módulo: Master Data
	•	Gerenciar operadoras
	•	Metadados
	•	Contas contábeis (opcional)

⸻

7. INDEXAÇÃO

CREATE INDEX idx_fact_indicador_operadora_tempo
  ON fact_indicador_valor (operadora_id, tempo_id);

CREATE INDEX idx_fact_indicador_tempo
  ON fact_indicador_valor (indicador_id, tempo_id);


⸻

8. ARQUITETURA DO PIPELINE
	1.	Staging → demonstracoes_contabeis_staging
	2.	Normalização → fact_saldo_contabil
	3.	Cálculos base → views intermediárias
	4.	Cálculo de indicadores → fact_indicador_valor
	5.	Agregações → fact_indicador_agg (opcional)
	6.	Dashboard → SELECT + JOIN

⸻

9. CHECKLIST FINAL (COPIAR PARA OUTROS AMBIENTES)
	•	Criar dimensões
	•	Criar fato de indicadores
	•	Criar tabela de regras
	•	Migrar dados antigos
	•	Adaptar backend para consultar nova estrutura
	•	Criar camada de admin
	•	Desativar indicadores colunados
	•	Rodar ETL completo de teste
	•	Rodar recálculo incremental
	•	Ajustar dashboard

⸻

11. VIEW DE COMPATIBILIDADE

Quando o frontend ainda espera indicadores em colunas, use a MV derivada do fato:

```
npm run data:pivot-fact   # cria/atualiza public.indicadores_metricas_v2 a partir do fact
```

Apontar o front para ela:

```
VITE_DATASET_VIEW=indicadores_metricas_v2
```

O backend também já usa `indicadores_metricas_v2` como padrão (DATASET_VIEW).

⸻

10. INSTRUÇÕES PARA O CHATGPT 5.1-CODEX-MAX

Você deve atuar como arquiteto de dados senior.
Use este documento como base para gerar SQL, migrações, ETL, scripts Node/Python e modelos React/Express.
Sempre considere escalabilidade, versionamento e performance.
Nunca gere indicadores como colunas: sempre como linhas.
Qualquer novo indicador deve gerar apenas uma nova linha em dim_indicador + regras associadas.
Toda execução deve alimentar fact_indicador_valor.

⸻

Use este documento como sua lousa principal para continuar o planejamento.

11. FLUXO RÁPIDO COM O PARQUET LOCAL

	•	Aplicar schema (inclui dimensões/fato): `psql "$DATABASE_URL" -f db/schema.sql`
	•	Importar dados brutos: `python3 scripts/import_parquet_dataset.py --parquet public/data/20251213_contas_ans.parquet`
	•	Materializar view colunada (staging): `npm run data:materialize`
	•	Migrar para o modelo em linhas: `npm run data:migrate-fact`
	•	Validar contagem: `SELECT COUNT(*) FROM fact_indicador_valor;`
