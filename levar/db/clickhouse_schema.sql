-- ClickHouse DDL for ANS dashboard (fact-in-lines)
-- Requires database creation outside (CREATE DATABASE ans_dashboard)

CREATE TABLE IF NOT EXISTS dim_operadora (
  reg_ans UInt64,
  nome String,
  modalidade LowCardinality(String),
  porte LowCardinality(String),
  uniodonto UInt8,
  ativa UInt8,
  created_at DateTime DEFAULT now(),
  updated_at DateTime DEFAULT now()
) ENGINE = ReplacingMergeTree(updated_at)
ORDER BY reg_ans;

CREATE TABLE IF NOT EXISTS dim_tempo (
  ano UInt16,
  trimestre UInt8,
  periodo_id UInt32,
  periodo_label String,
  created_at DateTime DEFAULT now(),
  updated_at DateTime DEFAULT now()
) ENGINE = ReplacingMergeTree(updated_at)
ORDER BY (ano, trimestre);

CREATE TABLE IF NOT EXISTS dim_indicador (
  indicador_id UInt64,
  codigo String,
  nome String,
  unidade String,
  categoria String,
  ativo UInt8 DEFAULT 1,
  created_at DateTime DEFAULT now(),
  updated_at DateTime DEFAULT now()
) ENGINE = ReplacingMergeTree(updated_at)
ORDER BY indicador_id;

CREATE TABLE IF NOT EXISTS indicador_regra (
  indicador_id UInt64,
  versao_regra UInt32,
  expressao_sql String,
  valido_desde Date DEFAULT today(),
  valido_ate Date,
  publicado UInt8 DEFAULT 1,
  criado_em DateTime DEFAULT now(),
  criado_por String DEFAULT 'system'
) ENGINE = ReplacingMergeTree(criado_em)
ORDER BY (indicador_id, versao_regra);

CREATE TABLE IF NOT EXISTS fact_indicador_valor (
  indicador_id UInt64,
  operadora_id UInt64,
  tempo_id UInt64,
  valor Decimal(20,6),
  versao_regra UInt32,
  calculado_em DateTime DEFAULT now(),
  fonte String DEFAULT 'ch-import'
) ENGINE = ReplacingMergeTree(calculado_em)
PARTITION BY toUInt16(tempo_id / 10)
ORDER BY (indicador_id, tempo_id, operadora_id);

-- Metadados para admin (ClickHouse only)
CREATE TABLE IF NOT EXISTS indicadores_custom (
  id UUID DEFAULT generateUUIDv4(),
  slug String,
  code String,
  nome String,
  descricao String,
  dataset_view String,
  formula_tokens String,
  formula_display String,
  filtros_default String,
  serie_config String,
  formato_valor String,
  trend String,
  show_in_catalog UInt8 DEFAULT 1,
  show_in_cards UInt8 DEFAULT 0,
  system_base UInt8 DEFAULT 0,
  published UInt8 DEFAULT 0,
  created_at DateTime DEFAULT now(),
  updated_at DateTime DEFAULT now()
) ENGINE = ReplacingMergeTree(updated_at)
ORDER BY id;

CREATE TABLE IF NOT EXISTS charts_custom (
  id UUID DEFAULT generateUUIDv4(),
  slug String,
  titulo String,
  subtitulo String,
  tipo String,
  col_span UInt8 DEFAULT 1,
  layout_order Int32 DEFAULT 0,
  series String,
  filtros String,
  published UInt8 DEFAULT 0,
  created_at DateTime DEFAULT now(),
  updated_at DateTime DEFAULT now()
) ENGINE = ReplacingMergeTree(updated_at)
ORDER BY id;

-- Staging equivalente ao demonstracoes_contabeis
CREATE TABLE IF NOT EXISTS demonstracoes_contabeis (
  data Date,
  reg_ans UInt64,
  cd_conta_contabil String,
  descricao String,
  vl_saldo_inicial Decimal(20,4),
  vl_saldo_final Decimal(20,4),
  ano UInt16,
  trimestre UInt8,
  operadora String,
  beneficiarios Int32,
  uniodonto UInt8,
  ativa UInt8,
  modalidade LowCardinality(String),
  porte LowCardinality(String),
  classe String,
  grupo String,
  subgrupo String,
  classe_normativa String,
  categoria_rn518 String
) ENGINE = MergeTree
PARTITION BY ano
ORDER BY (reg_ans, ano, trimestre, cd_conta_contabil);

-- View base: indicadores_curados (ClickHouse syntax)
CREATE OR REPLACE VIEW indicadores_curados AS
WITH base AS (
  SELECT
    reg_ans,
    anyIf(operadora, operadora != '') AS nome_operadora,
    anyIf(modalidade, modalidade != '') AS modalidade,
    maxOrNull(beneficiarios) AS qt_beneficiarios,
    maxOrNull(porte) AS porte,
    maxOrNull(toUInt8(uniodonto)) AS uniodonto,
    maxOrNull(toUInt8(ativa)) AS ativa,
    ano,
    trimestre,
    sumIf(vl_saldo_final, cd_conta_contabil = '3') AS vr_receitas,
    sumIf(vl_saldo_final, cd_conta_contabil = '4') AS vr_despesas,
    sumIf(vl_saldo_final, cd_conta_contabil = '311') AS vr_contraprestacoes,
    sumIf(vl_saldo_final, cd_conta_contabil = '3111') AS vr_contraprestacoes_efetivas,
    sumIf(vl_saldo_final, cd_conta_contabil = '311121') AS vr_contraprestacoes_pre,
    sumIf(vl_saldo_final, cd_conta_contabil = '3117') AS vr_corresponsabilidade_cedida,
    sumIf(vl_saldo_final, cd_conta_contabil = '1231') AS vr_creditos_operacoes_saude,
    sumIf(vl_saldo_final, cd_conta_contabil = '41') AS vr_eventos_liquidos,
    sumIf(vl_saldo_final, cd_conta_contabil = '2111') AS vr_eventos_a_liquidar,
    sumIf(vl_saldo_final, cd_conta_contabil = '43') AS vr_desp_comerciais,
    sumIf(vl_saldo_final, cd_conta_contabil = '464119113') AS vr_desp_comerciais_promocoes,
    sumIf(vl_saldo_final, cd_conta_contabil = '46') AS vr_desp_administrativas,
    sumIf(vl_saldo_final, cd_conta_contabil = '44') AS vr_outras_desp_oper,
    sumIf(vl_saldo_final, cd_conta_contabil = '47') AS vr_desp_tributos,
    sumIf(vl_saldo_final, cd_conta_contabil = '35') AS vr_receitas_fin,
    sumIf(vl_saldo_final, cd_conta_contabil = '36') AS vr_receitas_patrimoniais,
    sumIf(vl_saldo_final, cd_conta_contabil = '45') AS vr_despesas_fin,
    sumIf(vl_saldo_final, cd_conta_contabil = '33') AS vr_outras_receitas_operacionais,
    sumIf(vl_saldo_final, cd_conta_contabil = '12') AS vr_ativo_circulante,
    sumIf(vl_saldo_final, cd_conta_contabil = '13') AS vr_ativo_permanente,
    sumIf(vl_saldo_final, cd_conta_contabil = '21') AS vr_passivo_circulante,
    sumIf(vl_saldo_final, cd_conta_contabil = '23') AS vr_passivo_nao_circulante,
    sumIf(vl_saldo_final, cd_conta_contabil = '25') AS vr_patrimonio_liquido,
    sumIf(vl_saldo_final, cd_conta_contabil = '31') AS vr_ativos_garantidores,
    sumIf(vl_saldo_final, cd_conta_contabil = '32') AS vr_provisoes_tecnicas,
    sumIf(vl_saldo_final, cd_conta_contabil = '2521') AS vr_pl_ajustado,
    sumIf(vl_saldo_final, cd_conta_contabil = '2522') AS vr_margem_solvencia_exigida,
    sumIf(vl_saldo_final, cd_conta_contabil = '61') AS vr_conta_61
  FROM demonstracoes_contabeis
  GROUP BY reg_ans, ano, trimestre
), lagged AS (
  SELECT
    *,
    lagInFrame(vr_eventos_liquidos) OVER (PARTITION BY reg_ans, ano ORDER BY trimestre) AS prev_vr_eventos_liquidos,
    lagInFrame(vr_corresponsabilidade_cedida) OVER (PARTITION BY reg_ans, ano ORDER BY trimestre) AS prev_vr_corresponsabilidade_cedida,
    lagInFrame(vr_contraprestacoes) OVER (PARTITION BY reg_ans, ano ORDER BY trimestre) AS prev_vr_contraprestacoes,
    lagInFrame(vr_provisoes_tecnicas) OVER (PARTITION BY reg_ans, ano ORDER BY trimestre) AS prev_vr_provisoes_tecnicas,
    vr_eventos_liquidos - coalesce(lagInFrame(vr_eventos_liquidos) OVER (PARTITION BY reg_ans, ano ORDER BY trimestre), 0) AS delta_vr_eventos_liquidos,
    vr_corresponsabilidade_cedida - coalesce(lagInFrame(vr_corresponsabilidade_cedida) OVER (PARTITION BY reg_ans, ano ORDER BY trimestre), 0) AS delta_vr_corresponsabilidade_cedida,
    vr_contraprestacoes - coalesce(lagInFrame(vr_contraprestacoes) OVER (PARTITION BY reg_ans, ano ORDER BY trimestre), 0) AS delta_vr_contraprestacoes,
    vr_provisoes_tecnicas - coalesce(lagInFrame(vr_provisoes_tecnicas) OVER (PARTITION BY reg_ans, ano ORDER BY trimestre), 0) AS delta_vr_provisoes_tecnicas
  FROM base
)
SELECT
  reg_ans,
  nome_operadora,
  modalidade,
  uniodonto,
  ativa,
  qt_beneficiarios,
  porte,
  ano,
  trimestre,
  NULL AS periodo_raw,
  (ano * 10 + trimestre) AS periodo_id,
  concat(toString(ano), 'T', toString(trimestre)) AS periodo,
  row_number() OVER (PARTITION BY reg_ans, ano ORDER BY trimestre DESC) AS trimestre_rank,
  vr_receitas,
  vr_despesas,
  vr_contraprestacoes,
  vr_contraprestacoes_efetivas,
  vr_contraprestacoes_pre,
  vr_corresponsabilidade_cedida,
  vr_creditos_operacoes_saude,
  vr_eventos_liquidos,
  vr_eventos_a_liquidar,
  vr_desp_comerciais,
  vr_desp_comerciais_promocoes,
  vr_desp_administrativas,
  vr_outras_desp_oper,
  vr_desp_tributos,
  vr_receitas_fin,
  vr_receitas_patrimoniais,
  vr_despesas_fin,
  vr_outras_receitas_operacionais,
  vr_ativo_circulante,
  vr_ativo_permanente,
  vr_passivo_circulante,
  vr_passivo_nao_circulante,
  vr_patrimonio_liquido,
  vr_ativos_garantidores,
  vr_provisoes_tecnicas,
  vr_pl_ajustado,
  vr_margem_solvencia_exigida,
  vr_conta_61,
  coalesce(vr_receitas_fin,0) - coalesce(vr_despesas_fin,0) AS resultado_financeiro,
  coalesce(vr_receitas,0) - coalesce(vr_despesas,0) AS resultado_liquido,
  coalesce(vr_receitas,0) - coalesce(vr_despesas,0) AS resultado_liquido_calculado,
  coalesce(vr_receitas,0) - coalesce(vr_despesas,0) - coalesce(vr_conta_61,0) AS resultado_liquido_final_ans,
  coalesce(vr_receitas,0) - coalesce(vr_despesas,0) AS resultado_liquido_informado,
  prev_vr_eventos_liquidos,
  prev_vr_corresponsabilidade_cedida,
  prev_vr_contraprestacoes,
  prev_vr_provisoes_tecnicas,
  delta_vr_eventos_liquidos,
  delta_vr_corresponsabilidade_cedida,
  delta_vr_contraprestacoes,
  delta_vr_provisoes_tecnicas
FROM lagged;
